/**
 * The blocks in completion of CDS `[XSC]` `[XSA]` `[HDI]`, OData services `[XSC]` `[XSA]` and Classic roles `[XSC]`: whole
 * clauses, each offered where completion offers its first keyword (docs/specs/diagnostics/sql-intellisense.md §9.5). Pure
 * TypeScript, no VS Code dependency.
 */
import { previewBlockSnippet } from './block-snippets';
import { artifactBlock } from './card-text';
import type { SqlCompletionCandidate } from './intellisense-core';
import type { KeywordOption } from './keyword-reader';

export interface ArtifactBlockSnippet {
  readonly languages: readonly string[];
  /** `…` stands for the parts to fill in. */
  readonly label: string;
  /** The block is offered where completion offers this keyword, from its first word on. */
  readonly keyword: string;
  /** The key of the card that the keyword has at the place of the block: it can start other clauses, too. */
  readonly card: string;
  /** VS Code snippet text with one tab per indent level. */
  readonly body: string;
  /** The end of the code; left out when its first sign already follows the cursor. */
  readonly end: string;
  /** One sentence on what the block does. */
  readonly note: string;
}

const CDS = ['hdbcds', 'hdbdd'];
const ODATA = ['xsodata'];
const ROLE = ['hdbrole'];
const CARDINALITY = '0..*,0..1,1';

const MODIFICATIONS = [
  ['create', 'inserting the row'],
  ['update', 'updating the row'],
  ['delete', 'deleting the row'],
] as const;

/** The blocks in the order in which completion lists them. */
export const ARTIFACT_BLOCK_SNIPPETS: readonly ArtifactBlockSnippet[] = [
  {
    languages: CDS,
    label: 'view … as select from … { }',
    keyword: 'view',
    card: 'view',
    body: 'view ${1:MyView} as select from ${2:MyEntity} {\n\tkey ${3:id},\n\t${4:name}$0\n}',
    end: ';',
    note: 'A view with a key and a list of elements.',
  },
  {
    languages: CDS,
    label: 'Association to … on …',
    keyword: 'Association',
    card: 'association',
    body: `Association[\${1|${CARDINALITY}|}] to \${2:Items} on \${3:items}.\${4:order_id} = \${5:id}`,
    end: ';',
    note: 'An association with a condition, whose first path starts with the name of the association itself; in a `mixin`, the other side is `$projection.<element>`.',
  },
  {
    languages: CDS,
    label: 'mixin { } into { }',
    keyword: 'mixin',
    card: 'mixin',
    body: `mixin {\n\t\${1:items} : Association[\${2|${CARDINALITY}|}] to \${3:Items} on \${1:items}.\${4:order_id} = \\$projection.\${5:id};\n} into`,
    end: ' {\n\t${5:id},\n\t${1:items}$0\n}',
    note: 'An association that exists in this view only; `$projection` reads an element of the list of the view.',
  },
  {
    languages: CDS,
    label: 'technical configuration { }',
    keyword: 'technical configuration',
    card: 'technical configuration',
    body: 'technical configuration {\n\t${1|column store,row store|};$0\n}',
    end: ';',
    note: 'How the table stores its data; indexes and partitions can follow in the block.',
  },
  {
    languages: ['hdbcds'],
    label: 'generated … as identity (…)',
    keyword: 'generated always as identity',
    card: 'generated as identity',
    body: 'generated ${1|always,by default|} as identity (start with ${2:1} increment by ${3:1})',
    end: ';',
    note: 'The database numbers new rows: with `always` every row, with `by default` only rows without a value.',
  },
  {
    languages: ['hdbcds'],
    label: 'AccessPolicy … { role … { } }',
    keyword: 'AccessPolicy',
    card: 'accesspolicy',
    body: "AccessPolicy ${1:MyPolicy} {\n\trole ${2:MyRole} {\n\t\tgrant select on ${3:MyView} where ${4:region} = '${5:EMEA}';$0\n\t};\n}",
    end: ';',
    note: 'A role whose users read only the rows of the view that meet the condition; the view needs `with structured privilege check`.',
  },
  {
    languages: ODATA,
    label: 'association … principal … dependent …',
    keyword: 'association',
    card: 'association',
    body:
      'association "${1:OrderItems}"\n' +
      '\tprincipal "${2:Orders}"("${3:ID}") multiplicity "${4|1,0..1,1..*,*|}"\n' +
      '\tdependent "${5:Items}"("${6:ORDER_ID}") multiplicity "${7|*,1..*,0..1,1|}"',
    end: ';',
    note: 'Connects two entity sets by their columns; `navigates` then adds the navigation property to an entity set.',
  },
  {
    languages: ODATA,
    label: 'navigates (… as …)',
    keyword: 'navigates',
    card: 'navigates',
    body: 'navigates ("${1:OrderItems}" as "${2:Items}")',
    end: '',
    note: 'A navigation property: the name of an association of the service, then the name of the property.',
  },
  ...MODIFICATIONS.flatMap(([keyword, change]): ArtifactBlockSnippet[] => [
    {
      languages: ODATA,
      label: `${keyword} using …`,
      keyword,
      card: keyword,
      body: `${keyword} using "\${1:my.pkg::${keyword}_row}"`,
      end: '',
      note: `Calls the exit instead of ${change}: a procedure, or a function of a library as \`"<package>:<file>.xsjslib::<function>"\`.`,
    },
    {
      languages: ODATA,
      label: `${keyword} events (…)`,
      keyword,
      card: keyword,
      body: `${keyword} events (before "\${1:my.pkg::check_row}", after "\${2:my.pkg::log_row}")`,
      end: '',
      note: `Calls an exit before and one after ${change}; an error of either stops the request.`,
    },
  ]),
  {
    languages: ODATA,
    label: 'settings { }',
    keyword: 'settings',
    card: 'settings',
    body: 'settings {\n\t${1|support null,content cache-control "no-store",metadata cache-control "no-store"|};$0\n}',
    end: '',
    note: 'Settings of the whole service, each with a `;` at its end.',
  },
  {
    languages: ROLE,
    label: 'catalog sql object "…"."…": …;',
    keyword: 'catalog sql object',
    card: 'catalog sql object',
    body: 'catalog sql object "${1:MY_SCHEMA}"."${2:MY_TABLE}": ${3:SELECT}',
    end: ';',
    note: 'Grants privileges on an object of the catalog that has no design-time file.',
  },
  {
    languages: ROLE,
    label: 'package …: REPO.READ;',
    keyword: 'package',
    card: 'package',
    body: 'package ${1:my.pkg}: ${2:REPO.READ}',
    end: ';',
    note: 'Lets users read a package of the repository and its sub-packages.',
  },
];

const DETAIL: Readonly<Record<string, string>> = {
  hdbcds: 'CDS block',
  hdbdd: 'CDS block',
  xsodata: 'OData service block',
  hdbrole: 'Classic role block',
};

/** Blanks and comments; `--` starts a comment in roles only. */
const BLANK = /^(?:\s|\/\/[^\n]*|\/\*[^]*?\*\/)+/;
const ROLE_BLANK = /^(?:\s|(?:\/\/|--)[^\n]*|\/\*[^]*?\*\/)+/;

/**
 * The blocks for the `options` of a place that start with the text `typed` (in lower case). `after`: the code after the
 * cursor. The sort prefix `3~…` puts them after the keywords (`3_…`).
 */
export function artifactBlockCompletions(
  languageId: string,
  options: readonly KeywordOption[],
  typed: string,
  after: string
): readonly SqlCompletionCandidate[] {
  const next = after.replace(languageId === 'hdbrole' ? ROLE_BLANK : BLANK, '')[0];
  return ARTIFACT_BLOCK_SNIPPETS.flatMap(({ languages, label, keyword, card, body, end, note }, k) => {
    if (!languages.includes(languageId) || !keyword.toLowerCase().startsWith(typed)) return [];
    // an option whose text is the whole phrase starts at the cursor
    if (!options.some((o) => o.text === keyword && o.phrase === keyword && o.card === card)) return [];
    const code = next !== undefined && end.trimStart().startsWith(next) ? body : body + end;
    return [
      {
        label,
        insertText: code,
        isSnippet: true,
        filterText: keyword,
        kind: 'snippet' as const,
        detail: DETAIL[languageId],
        documentation: `${artifactBlock(languageId, previewBlockSnippet(code))}\n\n${note}`,
        sortPrefix: `3~${String(k).padStart(2, '0')}`,
      },
    ];
  });
}
