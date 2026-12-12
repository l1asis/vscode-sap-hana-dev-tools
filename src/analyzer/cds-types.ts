/**
 * The SQL types that CDS element types are created as `[XSC]` `[XSA]` `[HDI]`, from `cdsTypes` of the type conversion
 * catalog. Spec: `docs/specs/diagnostics/type-rules.md` §6.4. Pure TypeScript, no `vscode` import.
 */
import { CDS_TYPES, type CdsTypeEntry } from './type-catalog';

/** The guide writes a type name in more than one letter case (`Integer`, `integer`). */
const BY_NAME: ReadonlyMap<string, CdsTypeEntry> = new Map(CDS_TYPES.map((t) => [t.name.toLowerCase(), t]));

/** `[sap.cds::] [hana.] <name> [( <arguments> )]` */
const TYPE_TEXT = /^(sap\s*\.\s*cds\s*::\s*)?((?:hana\s*\.\s*)?[A-Za-z]\w*)\s*(?:\(([^()]*)\))?$/i;

/** The arguments as numbers, when they fit the bounds of `entry`; `undefined` for anything else. */
function argumentsOf(entry: CdsTypeEntry, text: string | undefined): readonly number[] | undefined {
  const limits = entry.arguments ?? [];
  if (text === undefined) return limits.length === 0 || entry.optionalArguments ? [] : undefined;
  const args = text.split(',').map((a) => (/^\s*\d+\s*$/.test(a) ? Number(a) : NaN));
  const fits = args.length === limits.length && args.every((n, i) => n >= limits[i].min && n <= (limits[i].max === 'precision' ? args[0] : Number(limits[i].max)));
  return fits ? args : undefined;
}

/**
 * The SQL type of the column that an element of the CDS type `text` becomes (`String(10)` gives `NVARCHAR(10)`).
 * `''` for a primitive type whose SQL type is not certain: the element is one column all the same. `undefined` for any
 * other type, which may be structured and stand for several columns. `declared`: the names of the file's own types,
 * contexts and imports, which are no primitive types.
 */
export function cdsSqlType(text: string, declared: ReadonlySet<string> = new Set()): string | undefined {
  const m = TYPE_TEXT.exec(text.trim());
  const entry = m ? BY_NAME.get(m[2].replace(/\s+/g, '').toLowerCase()) : undefined;
  if (!m || !entry || (m[1] === undefined && declared.has(m[2].split('.')[0].trim()))) return undefined;
  const args = entry.sqlType ? argumentsOf(entry, m[3]) : undefined;
  if (!args) return '';
  return args.length > 0 ? `${entry.sqlType}(${args.join(', ')})` : entry.sqlType!;
}
