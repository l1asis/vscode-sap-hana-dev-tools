/**
 * The keywords of a Classic `.hdbrole` `[XSC]` for the hover cards
 * (docs/specs/diagnostics/sql-intellisense.md §2.15) and completion (§2.16). Grammar:
 * docs/specs/artifacts/hdbrole-formatting.md §1. Pure TypeScript, no VS Code dependency.
 */
import { roleTokenize, type RoleToken } from '../formatter/hdbrole';
import { PRIVILEGE_ENUM_VALUES } from './json-artifact-keys';
import { KeywordReader, type KeywordCard, type KeywordMark, type KeywordOptions } from './keyword-reader';

export const ROLE_CARDS: Readonly<Record<string, KeywordCard>> = {
  role: {
    syntax: ['role <package>::<role> { <privileges> }'],
    text: 'A role of the repository. Its name must be the name of the file, with the package. `_SYS_REPO` owns the role; the procedure `_SYS_REPO.GRANT_ACTIVATED_ROLE` grants it.',
  },
  'extends role': {
    syntax: ['extends role <package>::<role>, <package>::<role>'],
    text: 'Includes other roles of the repository. A user with this role also has all their privileges.',
  },
  'extends catalog role': {
    syntax: ['extends catalog role "<role>", "<role>"'],
    text: 'Includes roles that were created in the catalog with SQL. `_SYS_REPO` must be able to grant them.',
  },
  'system privilege': {
    syntax: ['system privilege: <privilege>, <privilege>;'],
    text: 'Grants system privileges, which control administration tasks in the whole database.',
  },
  'catalog sql object': {
    syntax: ['catalog sql object "<schema>"."<object>": <privileges>;'],
    text: 'Grants privileges on an object by its name in the catalog. Use it for objects without a design-time file. For an object of the repository the privilege is lost when its file is activated again: use `sql object`.',
  },
  'sql object': {
    syntax: ['sql object <package>:<file>.<suffix>, <package>:<file>.<suffix>: <privileges>;'],
    text: 'Grants privileges on the objects that design-time files create, such as `.hdbtable`, `.hdbview`, `.hdbprocedure` or `.calculationview` files.',
  },
  'catalog schema': {
    syntax: ['catalog schema "<schema>": <privileges>;'],
    text: 'Grants privileges on all objects of a schema, by its name in the catalog. Use it for schemas without a `.hdbschema` file.',
  },
  schema: {
    syntax: ['schema <package>:<file>.hdbschema: <privileges>;'],
    text: 'Grants privileges on all objects of the schema that the `.hdbschema` file creates.',
  },
  package: {
    syntax: ['package <package>, <package>: <privileges>;'],
    text: 'Grants privileges on packages of the repository. They also apply to all sub-packages.',
  },
  'analytic privilege': {
    syntax: ['analytic privilege: <package>:<file>.analyticprivilege;'],
    text: 'Grants the analytic privileges of design-time files. They select the rows of a view that a user can read.',
  },
  'catalog analytic privilege': {
    syntax: ['catalog analytic privilege: "<privilege>";'],
    text: 'Grants analytic privileges by their names in the catalog.',
  },
  'application privilege': {
    syntax: ['application privilege: <package>::<privilege>;'],
    text: 'Grants application privileges, which an `.xsprivileges` file of the package defines. An application checks them, for example with `authorization` in `.xsaccess`.',
  },
  'with grant option': {
    syntax: ['<privilege> WITH GRANT OPTION'],
    text: 'Users with the role can grant the privileges to others.',
  },
};

const privilege = (name: string, text: string): readonly [string, KeywordCard] => [name.toLowerCase(), { syntax: [name], text }];

/** Privileges on objects and schemas; the ones of `.hdbgrants` have the same texts. */
const OBJECT_PRIVILEGES: ReadonlyMap<string, KeywordCard> = new Map([
  ...PRIVILEGE_ENUM_VALUES.map((p) => privilege(p.value, p.deprecated ? `${p.description}\n\n${p.deprecated}` : p.description)),
  privilege('ALTER', 'Change the definition of objects.'),
  privilege('DROP', 'Drop objects.'),
  privilege('INDEX', 'Create, change and drop indexes.'),
  privilege('DEBUG', 'Debug a procedure or a calculation view.'),
]);

/** Privileges on packages. Native: the package comes from this system; imported: from another one. */
const PACKAGE_PRIVILEGES: ReadonlyMap<string, KeywordCard> = new Map([
  privilege('REPO.READ', 'Read the package and its design-time objects.'),
  privilege('REPO.EDIT_NATIVE_OBJECTS', 'Change design-time objects in packages that were created in this system.'),
  privilege('REPO.ACTIVATE_NATIVE_OBJECTS', 'Activate design-time objects in packages that were created in this system.'),
  privilege('REPO.MAINTAIN_NATIVE_PACKAGES', 'Change and delete packages that were created in this system, and create sub-packages.'),
  privilege('REPO.EDIT_IMPORTED_OBJECTS', 'Change design-time objects in packages that were imported from another system.'),
  privilege('REPO.ACTIVATE_IMPORTED_OBJECTS', 'Activate design-time objects in packages that were imported from another system.'),
  privilege('REPO.MAINTAIN_IMPORTED_PACKAGES', 'Change and delete packages that were imported from another system, and create sub-packages.'),
]);

export const ROLE_PRIVILEGE_CARDS: readonly KeywordCard[] = [...OBJECT_PRIVILEGES.values(), ...PACKAGE_PRIVILEGES.values()];

/** The first words of a statement, with the privileges that can follow its last colon. */
const STATEMENTS: Readonly<Record<string, ReadonlyMap<string, KeywordCard> | undefined>> = {
  'system privilege': undefined,
  'catalog sql object': OBJECT_PRIVILEGES,
  'sql object': OBJECT_PRIVILEGES,
  'catalog schema': OBJECT_PRIVILEGES,
  schema: OBJECT_PRIVILEGES,
  package: PACKAGE_PRIVILEGES,
  'analytic privilege': undefined,
  'catalog analytic privilege': undefined,
  'application privilege': undefined,
};

/** The statements that name design-time files: `<package>:<file>.<suffix>` has a colon of its own. */
const NAMES_FILES: ReadonlySet<string> = new Set(['sql object', 'schema']);

class RoleReader extends KeywordReader<RoleToken> {
  read(): readonly KeywordMark[] {
    const named = this.take('role', 'role', this.i === 0);
    if (named) this.roleNames();
    while (this.take('extends role', 'extends role', named) || this.take('extends catalog role', 'extends catalog role', named)) this.roleNames();
    if (this.skip('{')) while (!this.done && !this.is('}')) this.statement();
    return this.marks;
  }

  complete(): KeywordOptions {
    this.read();
    return this.recordedOptions();
  }

  /** The names of a header clause: up to `{`, or to the next clause, which starts where no name continues. */
  private roleNames(): void {
    /** A name, or its next part, has to come next. */
    let open = true;
    while (!this.done && !this.is('{')) {
      if (!open && (this.word() === 'extends' || this.atPlace)) return;
      open = this.is('.') || this.is('::') || this.is(',');
      this.i++;
    }
  }

  private statement(): void {
    if (this.insideItem(/^[{;]$/)) return;
    // no other statement starts with the words of one
    const starter = Object.keys(STATEMENTS).find((s) => this.take(s));
    const end = this.statementEnd();
    const colon = this.privilegeColon(starter, end);
    const privileges = starter && STATEMENTS[starter];
    if (privileges && colon >= 0) {
      this.i = colon + 1;
      while (this.i < end) this.privilege(privileges);
    }
    // a statement without `;` at the cursor goes on there
    this.i = this.code[end]?.type === 'semi' ? end + 1 : end;
  }

  /** The index of the colon before the privileges: the last one, as `<package>:<file>` has a colon, too. */
  private privilegeColon(starter: string | undefined, end: number): number {
    let colon = -1;
    /** The name cannot be the one of a file (any more): it has quotes, a `::` or the colon of the file. */
    let named = false;
    for (let k = this.i; k < end; k++) {
      const { type } = this.code[k];
      if (type === 'comma') named = false;
      else if (type === 'qident' || type === 'dcolon') named = true;
      if (type !== 'colon') continue;
      colon = k;
      if (!this.unwritten(end - 1 - this.i)) continue;
      // before the cursor the last colon can still be the one of a file
      if (named || !NAMES_FILES.has(starter ?? '')) return k;
      named = true;
      colon = -1;
    }
    return colon;
  }

  /** The index of the `;` of the statement; without one, of the `}`. */
  private statementEnd(): number {
    let k = this.i;
    while (k < this.code.length && this.code[k].type !== 'semi' && this.code[k].type !== 'rbrace') k++;
    return k;
  }

  private privilege(privileges: ReadonlyMap<string, KeywordCard>): void {
    const starts = this.before === ':' || this.before === ',';
    if (this.take('WITH GRANT OPTION', 'with grant option', !starts)) return;
    for (const card of privileges.values()) this.offer(card.syntax[0], card, starts, 'constant');
    // `REPO.READ` is one name of three tokens
    if (this.is('.', 1) && this.word(2)) {
      const card = privileges.get(`${this.word()}.${this.word(2)}`);
      if (card) this.mark(card, 3);
      else this.i += 3;
      return;
    }
    for (const count of [2, 1]) {
      const card = privileges.get([this.word(), ...(count === 2 ? [this.word(1)] : [])].join(' '));
      if (card) return this.mark(card, count);
    }
    this.i++;
  }
}

/** The tokens without comments; a template placeholder in a name (`{{PACKAGE}}.roles::User`) is one name. */
function codeTokens(all: readonly RoleToken[], text: string): readonly RoleToken[] {
  const tokens = all.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment' && t.type !== 'raw');
  const out: RoleToken[] = [];
  for (let k = 0; k < tokens.length; k++) {
    const end = tokens[k + 4];
    if (/^\{\{\w+\}\}$/.test(tokens.slice(k, k + 5).map((t) => t.text).join('')) && end) {
      out.push({ ...tokens[k], type: 'word', text: text.slice(tokens[k].start, end.end), end: end.end });
      k += 4;
    } else out.push(tokens[k]);
  }
  return out;
}

export function roleKeywords(text: string): readonly KeywordMark[] {
  return new RoleReader(codeTokens(roleTokenize(text), text)).read();
}

/** What can stand after the tokens `before` of the role `text`, which end at the cursor. */
export function roleKeywordOptions(before: readonly RoleToken[], text: string): KeywordOptions {
  return new RoleReader(codeTokens(before, text), true).complete();
}
