import { onlyPlatform, targetsPlatform } from './target-platforms';
import {
  type AnalyzerContext,
  type AnalyzerDiagnostic,
  type CodeFixSuggestion,
} from './types';
import { readCalculationView, type CalculationViewNode } from './calculationview-model';
import { analyzeCalculationViewPerformance } from './calculationview-performance';
import { analyzeSourceColumns } from './calculationview-sources';
import type { XmlAttr, XmlElementNode } from './xml-parser';

interface AritySpec {
  readonly min: number;
  readonly max: number;
  readonly label: string;
}

const NODE_ARITY_SPECS: Readonly<Record<string, AritySpec>> = {
  'Calculation:ProjectionView': { min: 1, max: 1, label: 'exactly 1' },
  'Calculation:AggregationView': { min: 1, max: 1, label: 'exactly 1' },
  'Calculation:RankView': { min: 1, max: 1, label: 'exactly 1' },
  // [XSA] [HDI]: SAP HANA Cloud has no anonymization nodes
  'Calculation:AnonymizeView': { min: 1, max: 1, label: 'exactly 1' },
  'Calculation:JoinView': { min: 2, max: Number.POSITIVE_INFINITY, label: 'at least 2' },
  'Calculation:NonEquiJoinView': { min: 2, max: Number.POSITIVE_INFINITY, label: 'at least 2' },
  // one input: a node that splits the data for parallel processing
  'Calculation:UnionView': { min: 1, max: Number.POSITIVE_INFINITY, label: 'at least 1' },
  'Calculation:IntersectView': { min: 2, max: 2, label: 'exactly 2' },
  'Calculation:MinusView': { min: 2, max: 2, label: 'exactly 2' },
  'Calculation:StarJoinView': { min: 1, max: Number.POSITIVE_INFINITY, label: 'at least 1' },
  'Calculation:HierarchyView': { min: 1, max: Number.POSITIVE_INFINITY, label: 'at least 1' },
};

/**
 * `[XSC]` overrides of `NODE_ARITY_SPECS`: the SAP HANA Studio and Web Workbench modelers give a join
 * node exactly two inputs. Only the XS Advanced modelers offer the multi join with more than two
 * (`docs/specs/artifacts/calculationview-schema.md` §6.2).
 */
const XSC_NODE_ARITY_SPECS: Readonly<Record<string, AritySpec>> = {
  'Calculation:JoinView': { min: 2, max: 2, label: 'exactly 2' },
};

function collectElementsByName(node: XmlElementNode, names: ReadonlySet<string>, out: XmlElementNode[]): void {
  if (names.has(node.tagName)) out.push(node);
  for (const child of node.children) collectElementsByName(child, names, out);
}

/**
 * Finds cycles in the edges between the nodes: the ids of the nodes where one closes.
 */
function findViewCycles(nodes: readonly CalculationViewNode[]): Set<string> {
  const edges = new Map(nodes.filter((n) => n.id).map((n) => [n.id, n.inputs]));
  const cyclicIds = new Set<string>();
  const state = new Map<string, 'visiting' | 'done'>();

  const dfs = (id: string): void => {
    state.set(id, 'visiting');
    for (const edge of edges.get(id) ?? []) {
      if (!edges.has(edge.targetId)) continue;
      const st = state.get(edge.targetId);
      if (st === 'visiting') {
        cyclicIds.add(id);
        cyclicIds.add(edge.targetId);
      } else if (!st) {
        dfs(edge.targetId);
      }
    }
    state.set(id, 'done');
  };

  for (const id of edges.keys()) {
    if (!state.has(id)) dfs(id);
  }
  return cyclicIds;
}

/**
 * Builds a clean attribute deletion span including one preceding space when present.
 */
function deleteAttrSpan(text: string, attr: XmlAttr): { start: number; end: number; newText: string } {
  let start = attr.attrStart;
  while (start > 0 && (text[start - 1] === ' ' || text[start - 1] === '\t')) start--;
  return { start, end: attr.attrEnd, newText: '' };
}

/**
 * Analyzes `.calculationview` and `.hdbcalculationview` XML documents.
 */
export function analyzeCalculationView(ctx: AnalyzerContext): AnalyzerDiagnostic[] {
  const { text, languageId, options } = ctx;
  if (options?.calculationView === false) return [];

  const platforms = options?.targetPlatforms;
  // sql-intellisense.md §11.4: a .calculationview is an XS Advanced one when no target is XS Classic
  const isHdiArtifact = languageId === 'hdbcalculationview' || !targetsPlatform(platforms, 'xsc');

  const view = readCalculationView(text);
  const diagnostics: AnalyzerDiagnostic[] = [];

  // HANA-LINT-101: Well-formedness and root <Calculation:scenario id="...">
  for (const err of view.errors) {
    diagnostics.push({
      ruleId: 'HANA-LINT-101',
      category: 'calculationview',
      severity: 'error',
      message: `Malformed calculation view XML: ${err.message}.`,
      start: err.start,
      end: err.end,
      fixes: [],
    });
  }

  const { root } = view;
  if (!root) {
    if (view.errors.length === 0) {
      const first = view.roots[0];
      diagnostics.push({
        ruleId: 'HANA-LINT-101',
        category: 'calculationview',
        severity: 'error',
        message: "Malformed calculation view XML: missing root '<Calculation:scenario>' element.",
        start: first ? first.start : 0,
        end: first ? first.openTagEnd : Math.min(text.length, 40),
        fixes: [],
      });
    }
    return diagnostics;
  }

  const rootIdAttr = root.attrMap.get('id');
  if (!rootIdAttr || rootIdAttr.value.trim() === '') {
    diagnostics.push({
      ruleId: 'HANA-LINT-101',
      category: 'calculationview',
      severity: 'error',
      message: "Malformed calculation view XML: missing required 'id' attribute on <Calculation:scenario>.",
      start: root.start,
      end: root.openTagEnd,
      fixes: [],
    });
  }

  const nodeIds = new Set<string>();
  const calcViewIds = new Set<string>();

  for (const ds of view.dataSources) {
    const idAttr = ds.element.attrMap.get('id');
    if (idAttr?.value) {
      if (nodeIds.has(idAttr.value)) {
        diagnostics.push({
          ruleId: 'HANA-LINT-105',
          category: 'calculationview',
          severity: 'warning',
          message: `Duplicate ID '${idAttr.value}' across DataSource/calculationView nodes.`,
          start: idAttr.valueStart,
          end: idAttr.valueEnd,
          fixes: [],
        });
      }
      nodeIds.add(idAttr.value);
    }
  }

  for (const cv of view.nodes) {
    const idAttr = cv.element.attrMap.get('id');
    if (idAttr?.value) {
      if (nodeIds.has(idAttr.value)) {
        diagnostics.push({
          ruleId: 'HANA-LINT-105',
          category: 'calculationview',
          severity: 'warning',
          message: `Duplicate ID '${idAttr.value}' across DataSource/calculationView nodes.`,
          start: idAttr.valueStart,
          end: idAttr.valueEnd,
          fixes: [],
        });
      }
      nodeIds.add(idAttr.value);
      calcViewIds.add(idAttr.value);
    }
  }

  // Evaluate each <calculationView>: HANA-LINT-102 (inputs/cycles), HANA-LINT-103 (arity), HANA-LINT-107 (ScriptView)
  for (const { id: cvId, type: xsiType, inputs, element: cv } of view.nodes) {
    // HANA-LINT-107: Deprecated Calculation:ScriptView
    if (xsiType === 'Calculation:ScriptView' && isHdiArtifact) {
      const typeAttr = cv.attrMap.get('xsi:type')!;
      diagnostics.push({
        ruleId: 'HANA-LINT-107',
        category: 'calculationview',
        severity: onlyPlatform(platforms, 'cloud') ? 'error' : 'warning',
        tags: ['deprecated'],
        message:
          "XSC-only construct ('Calculation:ScriptView') found in HDI .hdbcalculationview. Convert scripted logic to a Table Function (.hdbfunction).",
        start: typeAttr.valueStart,
        end: typeAttr.valueEnd,
        fixes: [],
      });
    }

    // HANA-LINT-103: Input cardinality constraints by xsi:type
    const spec = (isHdiArtifact ? undefined : XSC_NODE_ARITY_SPECS[xsiType]) ?? NODE_ARITY_SPECS[xsiType];
    if (spec && (inputs.length < spec.min || inputs.length > spec.max)) {
      diagnostics.push({
        ruleId: 'HANA-LINT-103',
        category: 'calculationview',
        severity: 'error',
        message: `Node '${cvId || '(unnamed)'}' of type '${xsiType}' requires ${spec.label} <input> elements (found ${inputs.length}).`,
        start: cv.start,
        end: cv.openTagEnd,
        fixes: [],
      });
    }

    for (const { element: inp, targetId, targets } of inputs) {
      const nodeAttr = inp.attrMap.get('node');
      if (!nodeAttr || !nodeAttr.value.trim()) {
        diagnostics.push({
          ruleId: 'HANA-LINT-102',
          category: 'calculationview',
          severity: 'error',
          message: `Unresolved or cyclic node input '(missing node)' in calculationView '${cvId}'.`,
          start: inp.start,
          end: inp.openTagEnd,
          fixes: [],
        });
        continue;
      }

      if (targets.length === 0 || targetId === cvId) {
        diagnostics.push({
          ruleId: 'HANA-LINT-102',
          category: 'calculationview',
          severity: 'error',
          message: `Unresolved or cyclic node input '#${targetId}' in calculationView '${cvId}'.`,
          start: nodeAttr.valueStart,
          end: nodeAttr.valueEnd,
          fixes: [],
        });
      }
    }
  }

  // Detect indirect cycles among calculationViews
  const cyclicIds = findViewCycles(view.nodes);
  for (const cid of cyclicIds) {
    const cvNode = view.nodes.find((n) => n.id === cid);
    if (cvNode) {
      const idAttr = cvNode.element.attrMap.get('id')!;
      diagnostics.push({
        ruleId: 'HANA-LINT-102',
        category: 'calculationview',
        severity: 'error',
        message: `Unresolved or cyclic node input in calculationView '${cid}': dependency cycle detected.`,
        start: idAttr.valueStart,
        end: idAttr.valueEnd,
        fixes: [],
      });
    }
  }

  // HANA-LINT-104 & HANA-LINT-105: LogicalModel, CUBE vs DIMENSION measure checks, and mappings
  const dataCategoryAttr = root.attrMap.get('dataCategory');
  const dataCategory = dataCategoryAttr?.value ?? '';

  // HANA-LINT-104: data categories that a star join and a script view allow (calculationview-schema.md §6.3)
  if (dataCategoryAttr) {
    const nodeTypes = new Set(view.nodes.map((n) => n.type));
    const categoryProblems: string[] = [];
    // the modelers write a star join as shared dimensions, without a node type of its own (§12)
    if (view.semantics?.sharedDimensions.length || nodeTypes.has('Calculation:StarJoinView')) {
      if (!isHdiArtifact && dataCategory !== 'CUBE') {
        categoryProblems.push(
          `a star join requires dataCategory="CUBE" in an XS Classic calculation view (found '${dataCategory}')`
        );
      } else if (isHdiArtifact && dataCategory === 'DIMENSION') {
        categoryProblems.push('a star join cannot be used in a view with dataCategory="DIMENSION"');
      }
    }
    if (!isHdiArtifact && nodeTypes.has('Calculation:ScriptView') && dataCategory === 'DIMENSION') {
      categoryProblems.push(
        'a script-based XS Classic calculation view allows dataCategory="CUBE" or no data category, not "DIMENSION"'
      );
    }
    for (const problem of categoryProblems) {
      diagnostics.push({
        ruleId: 'HANA-LINT-104',
        category: 'calculationview',
        severity: 'error',
        message: `LogicalModel validation error: ${problem}.`,
        start: dataCategoryAttr.valueStart,
        end: dataCategoryAttr.valueEnd,
        fixes: [],
      });
    }
  }
  if (!view.semantics) {
    diagnostics.push({
      ruleId: 'HANA-LINT-104',
      category: 'calculationview',
      severity: 'error',
      message: 'LogicalModel validation error: missing <logicalModel> definition in calculation view.',
      start: root.start,
      end: root.openTagEnd,
      fixes: [],
    });
  } else {
    const lm = view.semantics.element;
    const lmIdAttr = lm.attrMap.get('id');
    if (lmIdAttr && calcViewIds.size > 0 && !calcViewIds.has(lmIdAttr.value)) {
      diagnostics.push({
        ruleId: 'HANA-LINT-104',
        category: 'calculationview',
        severity: 'warning',
        message: `LogicalModel validation error: logicalModel id '${lmIdAttr.value}' does not match any <calculationView id>.`,
        start: lmIdAttr.valueStart,
        end: lmIdAttr.valueEnd,
        fixes: [],
      });
    }

    const attrs: XmlElementNode[] = [];
    const measures: XmlElementNode[] = [];
    const mappings: XmlElementNode[] = [];
    collectElementsByName(lm, new Set(['attribute', 'calculatedAttribute']), attrs);
    collectElementsByName(lm, new Set(['measure', 'calculatedMeasure']), measures);
    collectElementsByName(lm, new Set(['keyMapping', 'measureMapping']), mappings);

    if (dataCategory === 'CUBE' && measures.length === 0) {
      diagnostics.push({
        ruleId: 'HANA-LINT-104',
        category: 'calculationview',
        severity: 'warning',
        message:
          'LogicalModel validation error: dataCategory="CUBE" must define at least one <measure>.',
        start: root.attrMap.get('dataCategory')?.valueStart ?? lm.start,
        end: root.attrMap.get('dataCategory')?.valueEnd ?? lm.openTagEnd,
        fixes: [],
      });
    } else if (dataCategory === 'DIMENSION' && measures.length > 0) {
      diagnostics.push({
        ruleId: 'HANA-LINT-104',
        category: 'calculationview',
        severity: 'error',
        message:
          'LogicalModel validation error: dataCategory="DIMENSION" cannot define measures.',
        start: measures[0].start,
        end: measures[0].openTagEnd,
        fixes: [],
      });
    }

    const seenLmFieldIds = new Set<string>();
    for (const field of [...attrs, ...measures]) {
      const fId = field.attrMap.get('id');
      if (!fId || !fId.value) continue;
      if (seenLmFieldIds.has(fId.value)) {
        diagnostics.push({
          ruleId: 'HANA-LINT-105',
          category: 'calculationview',
          severity: 'warning',
          message: `Duplicate ID '${fId.value}' in logicalModel attributes/measures.`,
          start: fId.valueStart,
          end: fId.valueEnd,
          fixes: [],
        });
      }
      seenLmFieldIds.add(fId.value);
    }

    const rootId = rootIdAttr?.value ?? '';
    // a view without nodes names the object of its data source, with or without the namespace
    const objects = view.nodes.length === 0 ? view.dataSources.flatMap((ds) => [ds.id, ...ds.objects.map((o) => o.name)]) : [];
    const objectNames = new Set(objects.flatMap((name) => [name, name.replace(/^.*::/, '')]));
    for (const mp of mappings) {
      const colObj = mp.attrMap.get('columnObjectName');
      if (
        colObj &&
        colObj.value &&
        !nodeIds.has(colObj.value) &&
        !objectNames.has(colObj.value) &&
        colObj.value !== rootId
      ) {
        diagnostics.push({
          ruleId: 'HANA-LINT-105',
          category: 'calculationview',
          severity: 'warning',
          message: `This mapping reads from '${colObj.value}', but the view has no node or data source of that name.`,
          start: colObj.valueStart,
          end: colObj.valueEnd,
          fixes: [],
        });
      }
    }
  }

  // HANA-LINT-106: Privilege checks (ANALYTIC_PRIVILEGE / checkAnalyticPrivileges / NONE)
  const applyPriv = root.attrMap.get('applyPrivilegeType');
  const checkAnalytic = root.attrMap.get('checkAnalyticPrivileges');

  const unprotected = applyPriv?.value === 'NONE' && (dataCategory === 'CUBE' || dataCategory === 'DIMENSION');
  if (applyPriv && (unprotected || applyPriv.value === 'ANALYTIC_PRIVILEGE')) {
    diagnostics.push({
      ruleId: 'HANA-LINT-106',
      category: 'calculationview',
      severity: unprotected ? 'information' : 'warning',
      message: unprotected
        ? 'The view checks no analytic privilege: whoever may select from it sees all rows. To restrict rows, set applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE" and grant analytic privileges.'
        : `Calculation view uses legacy analytic privilege setting ('${applyPriv.value}'). Prefer 'applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE"'.`,
      start: applyPriv.valueStart,
      end: applyPriv.valueEnd,
      fixes: [
        {
          title: 'Set applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE"',
          kind: 'quickfix',
          isPreferred: !unprotected,
          edits: [
            {
              start: applyPriv.valueStart,
              end: applyPriv.valueEnd,
              newText: '"SQL_ANALYTIC_PRIVILEGE"',
            },
          ],
        },
      ],
    });
  } else if (checkAnalytic && checkAnalytic.value === 'true') {
    const fix: CodeFixSuggestion = applyPriv
      ? {
          title: 'Remove legacy checkAnalyticPrivileges attribute',
          kind: 'quickfix',
          isPreferred: true,
          edits: [deleteAttrSpan(text, checkAnalytic)],
        }
      : {
          title: 'Replace checkAnalyticPrivileges with applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE"',
          kind: 'quickfix',
          isPreferred: true,
          edits: [
            {
              start: checkAnalytic.attrStart,
              end: checkAnalytic.attrEnd,
              newText: 'applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE"',
            },
          ],
        };

    diagnostics.push({
      ruleId: 'HANA-LINT-106',
      category: 'calculationview',
      severity: 'warning',
      message:
        "Calculation view uses legacy analytic privilege setting ('checkAnalyticPrivileges=\"true\"'). Prefer 'applyPrivilegeType=\"SQL_ANALYTIC_PRIVILEGE\"'.",
      start: checkAnalytic.attrStart,
      end: checkAnalytic.attrEnd,
      fixes: [fix],
    });
  }

  // HANA-LINT-107: XSC schemaName / defaultSchema constructs in HDI
  if (isHdiArtifact) {
    const defSchema = root.attrMap.get('defaultSchema');
    if (defSchema) {
      diagnostics.push({
        ruleId: 'HANA-LINT-107',
        category: 'calculationview',
        severity: 'warning',
        message:
          "XSC-only construct ('defaultSchema') found in HDI .hdbcalculationview. Remove defaultSchema and use schema-agnostic <resourceUri> references.",
        start: defSchema.attrStart,
        end: defSchema.attrEnd,
        fixes: [
          {
            title: "Remove XSC-only 'defaultSchema' attribute",
            kind: 'quickfix',
            isPreferred: true,
            edits: [deleteAttrSpan(text, defSchema)],
          },
        ],
      });
    }

    const columnObjects: XmlElementNode[] = [];
    collectElementsByName(root, new Set(['columnObject']), columnObjects);
    for (const co of columnObjects) {
      const schemaAttr = co.attrMap.get('schemaName');
      if (schemaAttr) {
        diagnostics.push({
          ruleId: 'HANA-LINT-107',
          category: 'calculationview',
          severity: 'warning',
          message:
            "XSC-only construct ('schemaName') found in HDI .hdbcalculationview. Use schema-agnostic <resourceUri>.",
          start: schemaAttr.attrStart,
          end: schemaAttr.attrEnd,
          fixes: [
            {
              title: "Remove 'schemaName' attribute from <columnObject>",
              kind: 'quickfix',
              isPreferred: true,
              edits: [deleteAttrSpan(text, schemaAttr)],
            },
          ],
        });
      }
    }
  }

  // HANA-LINT-108: columns that the object of a data source does not have (§5.1)
  diagnostics.push(...analyzeSourceColumns(text, view, options?.schemaIndex, options?.schemaIndexFile));

  // HANA-PERF-101 .. 108 (performance-rules.md §6)
  if (options?.performance !== false) {
    analyzeCalculationViewPerformance(text, root, view.nodes, isHdiArtifact, diagnostics);
  }

  return diagnostics;
}
