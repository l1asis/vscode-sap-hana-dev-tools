/** The input parameters of a view: from the catalog, in a form, and as the arguments of a query (`docs/specs/connectivity/data-preview.md` §3). Pure, no `vscode` import. */
import { sqlName } from '../sql/statement-generator';
import { textOf, typeOf } from './catalog-objects';
import { sqlLiteral } from './export-formats';
import type { FieldView } from './results-protocol';
import type { SqlRow, SqlType } from './sql';
import { isNumeric, kindOf, typedValue, typeNamed } from './sql-values';

export interface ViewParameter {
  readonly name: string;
  /** As SQL writes it. */
  readonly type: string;
  /** How the query passes the value: as an argument with its name, or as a `PLACEHOLDER`. */
  readonly by: 'name' | 'placeholder';
  /** The query fails without a value. */
  readonly required: boolean;
  /** One parameter takes several values. */
  readonly many: boolean;
  /** What the form starts with: a line for each value. */
  readonly start: string;
  readonly description?: string;
}

// ---- from the catalog ------------------------------------------------------------------------------------------------

/** The rows of `SYS.VIEW_PARAMETERS`, which do not tell the default itself. */
export const namedParameters = (rows: readonly SqlRow[]): ViewParameter[] =>
  rows.map((row) => ({ name: textOf(row.PARAMETER_NAME), type: typeOf(row), by: 'name', required: textOf(row.HAS_DEFAULT_VALUE) !== 'TRUE', many: false, start: '' }));

const QUOTED = `'(?:[^']|'')*'`;
const QUOTED_LIST = new RegExp(`^\\s*${QUOTED}(?:\\s*,\\s*${QUOTED})*\\s*$`);

/** The values of a list as the query has it, each on a line. */
function linesOf(list: string, type: string): string {
  if (QUOTED_LIST.test(list)) return [...list.matchAll(new RegExp(QUOTED, 'g'))].map(([value]) => value.slice(1, -1).replace(/''/g, "'")).join('\n');
  return isNumeric(typeNamed(type)) ? list.split(',').map((value) => value.trim()).join('\n') : list;
}

/** The rows of `BIMC_ALL_VARIABLES_VIEW`, without the variables that only filter. `assigned`: those of `BIMC_VARIABLE_VIEW`. */
export function placeholderParameters(all: readonly SqlRow[], assigned: readonly SqlRow[]): ViewParameter[] {
  const filters = new Set(assigned.filter((row) => !textOf(row.PLACEHOLDER_NAME)).map((row) => textOf(row.VARIABLE_NAME)));
  return all
    .filter((row) => textOf(row.VARIABLE_TYPE) !== 'VAR' && !filters.has(textOf(row.VARIABLE_NAME)))
    .sort((a, b) => Number(a.ORDER ?? 0) - Number(b.ORDER ?? 0))
    .map((row) => {
      const [name, type, standard, description] = [row.VARIABLE_NAME, row.COLUMN_SQL_TYPE, row.DEFAULT_VALUE, row.DESCRIPTION].map(textOf);
      const many = Number(row.MULTILINE) === 1;
      return {
        name,
        type,
        by: 'placeholder',
        required: Number(row.MANDATORY) === 1,
        many,
        start: many ? linesOf(standard, type) : standard,
        ...(description && description !== name ? { description } : {}),
      };
    });
}

// ---- form ----------------------------------------------------------------------------------------------------------

/** The fields of the form with the values that were entered last, or with the defaults. */
export function parameterFields(parameters: readonly ViewParameter[], entered?: readonly (string | null)[]): FieldView[] {
  return parameters.map(({ name, type, by, required, many, start, description }, i) => {
    const hasDefault = by === 'name' && !required;
    const note = [description, many && 'One value on each line', by === 'placeholder' && !required && 'Optional'].filter(Boolean).join('. ');
    return {
      name,
      type,
      value: entered ? entered[i] : hasDefault ? null : start,
      ...(by === 'placeholder' ? { box: 'none' as const } : hasDefault ? { box: 'default' as const } : {}),
      ...(note ? { note } : {}),
    };
  });
}

/** The fields with what was typed and what is wrong with it. */
export const markedFields = (parameters: readonly ViewParameter[], values: readonly (string | null)[], problems: readonly (string | undefined)[]): FieldView[] =>
  parameterFields(parameters, values).map((field, i) => ({ ...field, ...(problems[i] === undefined ? {} : { problem: problems[i] }) }));

/** What was typed for the one parameters fits the others as well. */
export const isSameForm = (one: readonly ViewParameter[], other: readonly ViewParameter[]): boolean =>
  one.length === other.length && one.every(({ name, type }, i) => name === other[i].name && type === other[i].type);

/** What was typed in the form of the database, or what is wrong with it. */
export function checkedText(typed: string, type: SqlType): { readonly text: string } | { readonly problem: string } {
  const text = typed.trim();
  // a literal can have the end of the day, which the driver refuses for a `?`
  if (kindOf(type) === 'time' && text === '24:00:00') return { text };
  const checked = typedValue(typed, type);
  if ('problem' in checked) return checked;
  switch (kindOf(type)) {
    case 'integer':
    case 'date':
    case 'time':
    case 'timestamp':
      return { text: String(checked.value) };
    case 'decimal':
    case 'real':
    case 'double':
      if (kindOf(type) !== 'decimal' && !Number.isFinite(Number(text))) return { problem: 'The number is too large.' };
      return { text: text.replace(/^\+/, '').replace(/^(-?)\./, (_, sign: string) => `${sign}0.`).replace(/\.(?=e|$)/i, '') };
    case 'boolean':
    case 'binary':
      return { text: String(Buffer.isBuffer(checked.value) ? text : checked.value).toUpperCase() };
    default:
      return { text: typed };
  }
}

const inQuotes = (text: string): string => `'${text.replace(/'/g, "''")}'`;
const TEXT = typeNamed('NVARCHAR');

/** The argument for one parameter; empty when it is left out. */
function argumentOf({ name, type, by, required, many }: ViewParameter, value: string | null): { readonly text: string } | { readonly problem: string } {
  const own = typeNamed(type);
  if (by === 'name') {
    if (value === null) return { text: required ? `${sqlName(name)} => NULL` : '' };
    const checked = checkedText(value, own);
    return 'problem' in checked ? checked : { text: `${sqlName(name)} => ${sqlLiteral(checked.text, own)}` };
  }
  const values = (many ? (value ?? '').split(/\r\n|\r|\n/) : [value ?? '']).filter((text) => text !== '');
  if (!values.length) return required ? { problem: 'Enter a value.' } : { text: '' };
  const checked = values.map((text) => checkedText(text, own));
  const wrong = checked.find((one) => 'problem' in one);
  if (wrong) return wrong;
  const texts = checked.map((one) => ('text' in one ? one.text : ''));
  const passed = many && !isNumeric(own) ? texts.map(inQuotes).join(', ') : texts.join(', ');
  return { text: `PLACEHOLDER."${`$$${name}$$`.replace(/"/g, '""')}" => ${sqlLiteral(passed, TEXT)}` };
}

/** The arguments of the query for the values of the form, or what is wrong with each of them. */
export function parameterArguments(parameters: readonly ViewParameter[], values: readonly (string | null)[]): { readonly arguments: readonly string[] } | { readonly problems: readonly (string | undefined)[] } {
  const found = parameters.map((parameter, i) => argumentOf(parameter, values[i] ?? null));
  if (found.some((one) => 'problem' in one)) return { problems: found.map((one) => ('problem' in one ? one.problem : undefined)) };
  return { arguments: found.flatMap((one) => ('text' in one && one.text ? [one.text] : [])) };
}
