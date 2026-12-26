/**
 * `HANA-PERF-201` to `HANA-PERF-203`: SQL statements that XSJS code prepares or runs on every iteration of a loop
 * `[XSC]` `[XSA]`. Works on the tokens of the file: brackets, loops, functions and the assignments of names.
 * Spec: docs/specs/diagnostics/performance-rules.md §10.
 */
import { scanJsTokens, type JsToken } from '../xsjs/js-view';
import { decodeStringArgument } from '../xsjs/sql-strings';
import { DML_WRITE_KEYWORDS } from './keyword-sets';
import { type AnalyzerDiagnostic } from './types';

/** A loop with at most this many iterations, by the numbers or the array written in the code, is not reported (§10.1). */
const FEW_ITERATIONS = 10;
/** The most top-level tokens of one expression that are read, and the most steps from a name to its text. */
const MAX_EXPRESSION = 4000;
const MAX_STEPS = 12;
/** The most tokens and expressions that are read to judge one call, and the most characters of its text. */
const MAX_WORK = 20000;
const MAX_TEXT = 100000;

const CLOSERS: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };
const CONTROL_PARENS: ReadonlySet<string> = new Set(['if', 'for', 'while', 'switch', 'with', 'catch', 'each', 'await', 'return', 'typeof']);
/** Array methods that run their callback once for each element. */
const ELEMENT_METHODS: ReadonlySet<string> = new Set(['forEach', 'map']);
/** Array methods that change the array. */
const MUTATORS: ReadonlySet<string> = new Set(['push', 'unshift', 'splice', 'pop', 'shift', 'sort', 'reverse', 'fill']);
/** Methods and functions whose result depends only on the text and the arguments. */
const PURE_CALLS: ReadonlySet<string> = new Set(['concat', 'join', 'replace', 'trim', 'toUpperCase', 'toLowerCase', 'toString', 'substring', 'substr', 'slice', 'String']);
const OPERATOR_WORDS: ReadonlySet<string> = new Set(['in', 'of', 'instanceof', 'typeof', 'new', 'void', 'delete', 'await', 'yield', 'return', 'throw', 'case', 'else', 'do', 'var', 'let', 'const']);
/** Words of an expression that are no names. */
const VALUE_WORDS: ReadonlySet<string> = new Set(['true', 'false', 'null', 'undefined', 'this', 'await', 'typeof', 'void', 'in', 'instanceof']);
const EXITS: ReadonlySet<string> = new Set(['return', 'throw', 'break', 'continue', 'case', 'default']);

/** A loop, or the body of a function, as an inclusive range of tokens. */
interface Region {
  readonly kind: 'loop' | 'callback' | 'function';
  readonly start: number;
  readonly end: number;
  /** The names that get a new value on every iteration by the form of the loop. */
  readonly vars: ReadonlySet<string>;
  readonly few: boolean;
}

/** A place that gives a name a value. */
interface Write {
  /** The token of the name. */
  readonly at: number;
  /** The scope that the name belongs to. */
  readonly scope: number;
  /** `=`; an operator such as `+=`; or `?` for a value that is not read (`++`, a pattern, a changed property). */
  readonly op: '=' | '+=' | '?';
  /** The value, an exclusive range of tokens. */
  readonly from: number;
  readonly to: number;
}

/** What is known of the text of a statement. */
interface SqlText {
  /** The text as far as it is known; an unknown part is U+FFFD. */
  readonly value: string;
  /** Every part is known. */
  readonly exact: boolean;
}

const UNKNOWN: SqlText = { value: '\ufffd', exact: false };

class XsjsCode {
  /** The other bracket of a bracket token, or -1. */
  private readonly match: Int32Array;
  /** The innermost open bracket around a token, or -1. */
  private readonly parent: Int32Array;
  /** The `{` of the innermost function body around a token, or -1. */
  private readonly func: Int32Array;
  private readonly functionBodies = new Set<number>();
  private readonly functions: Region[] = [];
  private readonly declared = new Map<string, Set<number>>();
  /** The writes of each name by scope, in the order of the text. */
  private readonly writes = new Map<string, Map<number, Write[]>>();
  private readonly blockExits = new Map<number, number[]>();
  private readonly statementEnds = new Map<number, number>();
  /** The work that is left to judge the current call. */
  private budget = MAX_WORK;

  constructor(
    private readonly text: string,
    readonly tokens: readonly JsToken[]
  ) {
    const n = this.tokens.length;
    this.match = new Int32Array(n).fill(-1);
    this.parent = new Int32Array(n).fill(-1);
    this.func = new Int32Array(n).fill(-1);
    this.matchBrackets();
    this.findFunctions();
    this.findWrites();
  }

  private is(k: number, ch: string): boolean {
    const t = this.tokens[k];
    return t !== undefined && t.kind === 'punct' && t.text === ch;
  }

  private word(k: number): string {
    const t = this.tokens[k];
    return t?.kind === 'word' ? t.text : '';
  }

  /** The word `k` is a property (`a.b`). */
  private isProperty(k: number): boolean {
    return this.is(k - 1, '.') && !this.is(k - 2, '.');
  }

  private isArrow(k: number): boolean {
    return this.is(k, '=') && this.is(k + 1, '>') && this.tokens[k].end === this.tokens[k + 1].start;
  }

  private matchBrackets(): void {
    const stack: number[] = [];
    for (let k = 0; k < this.tokens.length; k++) {
      const t = this.tokens[k];
      const top = stack.length > 0 ? stack[stack.length - 1] : -1;
      if (t.kind === 'punct' && (t.text === ')' || t.text === ']' || t.text === '}')) {
        if (top >= 0 && CLOSERS[this.tokens[top].text] === t.text) {
          stack.pop();
          this.match[top] = k;
          this.match[k] = top;
        }
        this.parent[k] = stack.length > 0 ? stack[stack.length - 1] : -1;
        continue;
      }
      this.parent[k] = top;
      if (t.kind === 'punct' && t.text in CLOSERS) stack.push(k);
    }
  }

  /** There is a line break between the tokens `k - 1` and `k`. */
  private newLineBefore(k: number): boolean {
    const text = this.text;
    for (let i = this.tokens[k - 1].end; i < this.tokens[k].start; i++) if (text[i] === '\n') return true;
    return false;
  }

  /** A statement ends at the line break before `k`, because `k` cannot continue it. */
  private endsBefore(k: number): boolean {
    const prev = this.tokens[k - 1];
    const t = this.tokens[k];
    if (t.kind === 'punct' || (t.kind === 'literal' && t.text[0] === '}') || t.text === 'in' || t.text === 'instanceof' || t.text === 'of') return false;
    const operand = prev.kind === 'literal' ? !prev.text.endsWith('${') : prev.kind === 'word' ? !OPERATOR_WORDS.has(prev.text) : prev.text === ')' || prev.text === ']' || prev.text === '}';
    return operand && this.newLineBefore(k);
  }

  /** The index after the expression that starts at `k`: at a `,`, a `;`, the end of the brackets around it, or a line break. */
  private expressionEnd(k: number): number {
    let i = k;
    for (let steps = 0; i < this.tokens.length && steps < MAX_EXPRESSION; steps++) {
      const t = this.tokens[i];
      if (t.kind === 'punct') {
        if (t.text === ',' || t.text === ';' || t.text === ')' || t.text === ']' || t.text === '}') return i;
        if (t.text in CLOSERS) {
          if (this.match[i] < 0) return i;
          i = this.match[i] + 1;
          continue;
        }
      }
      if (i > k && this.endsBefore(i)) return i;
      i++;
    }
    return i;
  }

  /** The last token of the statement that starts at `k`. */
  private statementEnd(k: number, depth = 0): number {
    const visited: number[] = [];
    let i = k;
    let end = this.tokens.length - 1;
    for (;;) {
      const known = this.statementEnds.get(i);
      if (known !== undefined || i >= this.tokens.length || depth > 100) {
        end = known ?? Math.min(i, end);
        break;
      }
      visited.push(i);
      const w = this.word(i);
      if (this.is(i, '{')) {
        end = this.match[i] < 0 ? end : this.match[i];
        break;
      }
      const open = w === 'for' && !this.is(i + 1, '(') ? i + 2 : i + 1;
      if ((w === 'for' || w === 'while' || w === 'with' || w === 'if') && this.is(open, '(') && this.match[open] > 0) {
        const body = this.match[open] + 1;
        if (w === 'if') {
          const then = this.statementEnd(body, depth + 1);
          if (this.word(then + 1) !== 'else') {
            end = then;
            break;
          }
          i = then + 2;
        } else i = body;
        continue;
      }
      if (w === 'do') {
        const body = this.statementEnd(i + 1, depth + 1);
        end = this.word(body + 1) === 'while' && this.is(body + 2, '(') && this.match[body + 2] > 0 ? this.match[body + 2] : body;
        break;
      }
      if (w === 'try' || w === 'switch') {
        let at = i + 1;
        if (this.is(at, '(')) at = this.match[at] + 1;
        while (this.is(at, '{') && this.match[at] > 0) {
          end = this.match[at];
          at = end + 1;
          if (this.word(at) === 'catch') at = this.is(at + 1, '(') && this.match[at + 1] > 0 ? this.match[at + 1] + 1 : at + 1;
          else if (this.word(at) === 'finally') at++;
          else break;
        }
        break;
      }
      let at = i;
      do at = this.expressionEnd(at === i ? at : at + 1);
      while (this.is(at, ','));
      end = this.is(at, ';') ? at : at - 1;
      break;
    }
    end = Math.max(end, k);
    for (const v of visited) this.statementEnds.set(v, end);
    return end;
  }

  /** The names in the tokens from `from` up to `to`: parameters, or a pattern. */
  private namesIn(from: number, to: number): Set<string> {
    const names = new Set<string>();
    for (let k = from; k < to; k++) if (this.word(k) && !this.isProperty(k) && !this.is(k + 1, ':')) names.add(this.word(k));
    return names;
  }

  private declare(name: string, scope: number): void {
    const scopes = this.declared.get(name);
    if (scopes) scopes.add(scope);
    else this.declared.set(name, new Set([scope]));
  }

  /** The first token of the method call `<list>.forEach(` whose argument starts at `k`, or -1: the index of `forEach`. */
  private elementMethodBefore(k: number): number {
    return this.is(k - 1, '(') && ELEMENT_METHODS.has(this.word(k - 2)) && this.is(k - 3, '.') ? k - 2 : -1;
  }

  private findFunctions(): void {
    const add = (first: number, params: ReadonlySet<string>, body: number, end: number): void => {
      const block = this.is(body, '{');
      if (block) {
        this.functionBodies.add(body);
        for (const p of params) this.declare(p, body);
      }
      const start = this.word(first - 1) === 'async' ? first - 1 : first;
      const method = this.elementMethodBefore(start);
      if (method >= 0) {
        this.functions.push({ kind: 'callback', start: body, end, vars: params, few: false });
        return;
      }
      // a function that is called where it is written runs with the code around it
      const called = this.is(end + 1, '(') || (this.is(end + 1, ')') && this.is(end + 2, '('));
      if (called && this.is(start - 1, '(') && !this.word(start - 2)) return;
      this.functions.push({ kind: 'function', start: body, end, vars: params, few: false });
    };
    for (let k = 0; k < this.tokens.length; k++) {
      if (this.is(k, '(') && this.match[k] > 0) {
        const close = this.match[k];
        const params = (): Set<string> => this.namesIn(k + 1, close);
        if (this.isArrow(close + 1)) {
          const body = close + 3;
          add(k, params(), body, this.is(body, '{') ? this.match[body] : this.expressionEnd(body) - 1);
        } else if (this.is(close + 1, '{') && this.match[close + 1] > 0) {
          const name = this.word(k - 1);
          if (!name && !this.is(k - 1, '*')) continue;
          if (CONTROL_PARENS.has(name) && !this.isProperty(k - 1)) continue;
          let first = k - 1;
          for (let i = k - 1; i >= Math.max(0, k - 3); i--) if (this.word(i) === 'function') first = i;
          add(first, params(), close + 1, this.match[close + 1]);
        }
      } else if (this.word(k) && this.isArrow(k + 1)) {
        const body = k + 3;
        add(k, new Set([this.word(k)]), body, this.is(body, '{') ? this.match[body] : this.expressionEnd(body) - 1);
      }
    }
    for (let k = 0; k < this.tokens.length; k++) {
      const p = this.parent[k];
      this.func[k] = p < 0 ? -1 : this.functionBodies.has(p) ? p : this.func[p];
    }
  }

  /** The `{` of the block around the token `k`, or -1. */
  private blockOf(k: number): number {
    let p = this.parent[k];
    while (p >= 0 && !this.is(p, '{')) p = this.parent[p];
    return p;
  }

  private addWrite(at: number, op: Write['op'], from = at, to = at): void {
    const name = this.tokens[at].text;
    const scope = this.scopeOf(name, at);
    let scopes = this.writes.get(name);
    if (!scopes) this.writes.set(name, (scopes = new Map()));
    const list = scopes.get(scope);
    const write = { at, scope, op, from, to };
    if (list) list.push(write);
    else scopes.set(scope, [write]);
  }

  private findWrites(): void {
    const n = this.tokens.length;
    const found: { at: number; op: Write['op']; from?: number; to?: number }[] = [];
    for (let k = 0; k < n; k++) {
      const w = this.word(k);
      if (!w || this.isProperty(k)) continue;
      if (w === 'var' || w === 'let' || w === 'const') {
        const scope = w === 'var' ? this.func[k] : this.blockOf(k);
        let i = k + 1;
        for (;;) {
          if ((this.is(i, '{') || this.is(i, '[')) && this.match[i] > 0) {
            for (let j = i + 1; j < this.match[i]; j++) {
              if (!this.word(j) || this.is(j + 1, ':')) continue;
              this.declare(this.word(j), scope);
              found.push({ at: j, op: '?' });
            }
            i = this.match[i] + 1;
          } else if (this.word(i)) {
            this.declare(this.word(i), scope);
            i++;
          } else break;
          if (this.is(i, '=')) i = this.expressionEnd(i + 1);
          if (!this.is(i, ',')) break;
          i++;
        }
        continue;
      }
      // `a.b[c]` up to its last part
      let i = k + 1;
      let mutates = false;
      while (i < n) {
        if (this.is(i, '.') && this.word(i + 1)) {
          mutates = this.is(i + 2, '(') && MUTATORS.has(this.word(i + 1));
          if (mutates) break;
          i += 2;
        } else if (this.is(i, '[') && this.match[i] > 0) i = this.match[i] + 1;
        else break;
      }
      const plain = i === k + 1;
      if (mutates) found.push({ at: k, op: '?' });
      else if (this.is(i, '=') && !this.is(i + 1, '=') && !this.isArrow(i)) {
        if (plain) found.push({ at: k, op: '=', from: i + 1, to: this.expressionEnd(i + 1) });
        else found.push({ at: k, op: '?' });
      } else if (this.tokens[i]?.kind === 'punct' && '+-*/%&|^'.includes(this.tokens[i].text) && this.is(i + 1, '=') && this.tokens[i].end === this.tokens[i + 1].start) {
        if (plain && this.is(i, '+')) found.push({ at: k, op: '+=', from: i + 2, to: this.expressionEnd(i + 2) });
        else found.push({ at: k, op: '?' });
      } else if (this.isStep(i) && !this.newLineBefore(i)) found.push({ at: k, op: '?' });
      else if (k >= 2 && this.isStep(k - 2)) found.push({ at: k, op: '?' });
    }
    // the scope of a name is known once every declaration is
    found.sort((a, b) => a.at - b.at);
    for (const f of found) this.addWrite(f.at, f.op, f.from, f.to);
  }

  /** `++` or `--` at `k`. */
  private isStep(k: number): boolean {
    return (this.is(k, '+') || this.is(k, '-')) && this.is(k + 1, this.tokens[k].text) && this.tokens[k].end === this.tokens[k + 1].start;
  }

  /** The scope that declares `name` for the token `k`: the `{` of a block or function body, or -1 for the file. */
  private scopeOf(name: string, k: number): number {
    const scopes = this.declared.get(name);
    if (!scopes) return -1;
    let p = this.parent[k];
    while (p >= 0) {
      if (scopes.has(p)) return p;
      p = this.parent[p];
    }
    return -1;
  }

  private writesOf(name: string, k: number): readonly Write[] {
    return this.writes.get(name)?.get(this.scopeOf(name, k)) ?? [];
  }

  /** How many of `writes` are before the token `k`. */
  private countBefore(writes: readonly Write[], k: number): number {
    let low = 0;
    let high = writes.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (writes[mid].at < k) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  /** One of `writes` is inside `loop`. */
  private isWrittenIn(writes: readonly Write[], loop: Region): boolean {
    return this.countBefore(writes, loop.start) < this.countBefore(writes, loop.end + 1);
  }

  /** The loops and functions of the file, by their first token; an outer one before an inner one. */
  regions(): Region[] {
    const out: Region[] = [];
    for (const f of this.functions) {
      if (f.kind !== 'callback') out.push(f);
      else {
        // `<list>.forEach(` before the callback
        let open = this.parent[f.start];
        while (open >= 0 && !ELEMENT_METHODS.has(this.word(open - 1))) open = this.parent[open];
        out.push({ ...f, few: open > 0 && this.isShortList(this.chainStart(open - 3), open - 2) });
      }
    }
    for (let k = 0; k < this.tokens.length; k++) {
      const w = this.word(k);
      if ((w !== 'for' && w !== 'while' && w !== 'do') || this.isProperty(k) || this.is(k + 1, ':')) continue;
      if (w === 'do') {
        const body = this.statementEnd(k + 1);
        const open = body + 2;
        const close = this.word(body + 1) === 'while' && this.is(open, '(') ? this.match[open] : -1;
        out.push({ kind: 'loop', start: k + 1, end: close > 0 ? close : body, vars: new Set(), few: close > 0 && this.countsToFew(open + 1, close) });
        continue;
      }
      const open = this.is(k + 1, '(') ? k + 1 : k + 2;
      const close = this.is(open, '(') ? this.match[open] : -1;
      if (close < 0) continue;
      if (w === 'while') {
        // the end of `do … while (…)` has no body: its loop is read at the `do`
        const end = this.is(close + 1, ';') ? close : this.statementEnd(close + 1);
        if (!this.isDoWhile(k)) out.push({ kind: 'loop', start: open + 1, end, vars: new Set(), few: this.countsToFew(open + 1, close) });
        continue;
      }
      const end = this.statementEnd(close + 1);
      const semi = this.nextAtLevel(open + 1, close, ';');
      if (semi >= 0) {
        out.push({ kind: 'loop', start: semi + 1, end, vars: new Set(), few: this.isShortCount(open + 1, semi, close) });
        continue;
      }
      let of = open + 1;
      while (of < close && this.word(of) !== 'of' && this.word(of) !== 'in') of = this.match[of] > of ? this.match[of] + 1 : of + 1;
      out.push({ kind: 'loop', start: close + 1, end, vars: this.namesIn(open + 1, of), few: of < close && this.isShortList(of + 1, close) });
    }
    return out.sort((a, b) => a.start - b.start || b.end - a.end);
  }

  private isDoWhile(k: number): boolean {
    // the statement of a `do` ends with the `)` of its `while`
    const prev = this.is(k - 1, '}') ? this.match[k - 1] - 1 : -1;
    return this.word(prev) === 'do' || (prev < 0 && this.doEnds().has(k));
  }

  private doWhiles: Set<number> | undefined;
  /** The `while` words that end a `do` whose body has no braces. */
  private doEnds(): Set<number> {
    if (!this.doWhiles) {
      this.doWhiles = new Set();
      for (let k = 0; k < this.tokens.length; k++) if (this.word(k) === 'do' && !this.isProperty(k)) this.doWhiles.add(this.statementEnd(k + 1) + 1);
    }
    return this.doWhiles;
  }

  private nextAtLevel(from: number, to: number, ch: string): number {
    for (let k = from; k < to; k++) {
      if (this.is(k, ch)) return k;
      if (this.match[k] > k) k = this.match[k];
    }
    return -1;
  }

  /** The number that the tokens from `from` up to `to` are: a number, or a name that only ever is that number. */
  private numberAt(from: number, to: number): number {
    if (to - from !== 1) return NaN;
    const t = this.tokens[from];
    if (t.kind === 'literal') return /^[0-9]/.test(t.text) ? Number(t.text) : NaN;
    if (t.kind !== 'word') return NaN;
    const writes = this.writesOf(t.text, from);
    if (writes.length !== 1 || writes[0].op !== '=' || writes[0].to - writes[0].from !== 1) return NaN;
    const v = this.tokens[writes[0].from];
    return v.kind === 'literal' && /^[0-9]/.test(v.text) ? Number(v.text) : NaN;
  }

  /** `<name> < <number>` with a small number, in the condition of a `while`: attempts, not rows. */
  private countsToFew(from: number, to: number): boolean {
    for (let k = from; k < to; k++) {
      if (!this.is(k, '<')) continue;
      const at = this.is(k + 1, '=') ? k + 2 : k + 1;
      const next = this.tokens[at + 1];
      if (at + 1 === to || (next?.kind === 'punct' && '&|)'.includes(next.text))) return this.numberAt(at, at + 1) <= FEW_ITERATIONS;
    }
    return false;
  }

  /** `for (i = <a>; i < <b>; …)` with numbers that are close to each other, or with the length of a short list. */
  private isShortCount(from: number, semi: number, close: number): boolean {
    const second = this.nextAtLevel(semi + 1, close, ';');
    const condEnd = second < 0 ? close : second;
    for (let k = from; k < condEnd; k++) {
      if (this.word(k) === 'length' && this.isProperty(k)) return this.isShortList(this.chainStart(k - 2), k - 1);
    }
    let init = NaN;
    for (let k = from; k < semi; k++) if (this.is(k, '=')) { init = this.numberAt(k + 1, this.expressionEnd(k + 1)); break; }
    for (let k = semi + 1; k < condEnd; k++) {
      if (!this.is(k, '<') && !this.is(k, '>')) continue;
      const right = this.is(k + 1, '=') ? k + 2 : k + 1;
      const limit = this.numberAt(right, condEnd);
      return Math.abs((Number.isNaN(limit) ? this.numberAt(semi + 1, k) : limit) - init) <= FEW_ITERATIONS;
    }
    return false;
  }

  /** The first token of the member chain that ends with the token `k`. */
  private chainStart(k: number): number {
    let i = k;
    while (i >= 0) {
      if (this.is(i, ')') || this.is(i, ']')) {
        const open = this.match[i];
        if (open < 0) return i;
        // `[1, 2]` itself, or `a[1]`, `f(1)`
        const before = this.tokens[open - 1];
        if (!before || (!(before.kind === 'word' && !OPERATOR_WORDS.has(before.text)) && !this.is(open - 1, ')') && !this.is(open - 1, ']'))) return open;
        i = open - 1;
      } else if (this.is(i - 1, '.')) i -= 2;
      else return i;
    }
    return 0;
  }

  /** The tokens from `from` up to `to` are an array or object with a few elements, or a name that only ever is one. */
  private isShortList(from: number, to: number): boolean {
    let at = from;
    let end = to;
    if (to - from === 1 && this.word(from)) {
      const writes = this.writesOf(this.word(from), from);
      if (writes.length !== 1 || writes[0].op !== '=') return false;
      at = writes[0].from;
      end = writes[0].to;
    }
    if (!(this.is(at, '[') || this.is(at, '{')) || this.match[at] !== end - 1 || end - 1 === at + 1) return false;
    let elements = 1;
    for (let k = at + 1; k < end - 1; k++) {
      if (this.is(k, '.') && this.is(k + 1, '.')) return false; // `...rows`
      if (this.is(k, ',') && k + 1 < end - 1) elements++;
      else if (this.match[k] > k) k = this.match[k];
    }
    return elements <= FEW_ITERATIONS;
  }

  /** The start tokens of the arguments of the call with the `(` at `open`, each up to its end. */
  args(open: number): { from: number; to: number }[] {
    const close = this.match[open];
    const out: { from: number; to: number }[] = [];
    let from = open + 1;
    while (from < close) {
      const comma = this.nextAtLevel(from, close, ',');
      out.push({ from, to: comma < 0 ? close : comma });
      if (comma < 0) break;
      from = comma + 1;
    }
    return out;
  }

  /**
   * The write `w` always runs before the token `k` in the same iteration: the block around it holds `k` too, and no
   * condition without braces stands before it.
   */
  private runsBefore(w: Write, k: number): boolean {
    if (w.at >= k) return false;
    const block = this.blockOf(w.at);
    if (block >= 0 && !(block < k && k < this.match[block])) return false;
    let first = w.at;
    while (first > 0 && !this.is(first - 1, ';') && !this.is(first - 1, '{') && !this.is(first - 1, '}') && !this.endsBefore(first)) first = this.match[first - 1] >= 0 && this.match[first - 1] < first - 1 ? this.match[first - 1] : first - 1;
    const w0 = this.word(first);
    return w0 !== 'if' && w0 !== 'else' && w0 !== 'for' && w0 !== 'while';
  }

  /** The last write of `writes` from the token `floor` up to `k`, without the one whose value holds `k` (`sql = sql + '…'`). */
  private lastBefore(writes: readonly Write[], k: number, floor = 0): Write | undefined {
    for (let i = this.countBefore(writes, k) - 1; i >= 0 && writes[i].at >= floor; i--) if (!(writes[i].from <= k && k < writes[i].to)) return writes[i];
    return undefined;
  }

  /** The name `name` has the same value at the token `k` on every iteration of `loop`. */
  private isFixedName(name: string, k: number, loop: Region, steps: number): boolean {
    if (steps > MAX_STEPS || loop.vars.has(name)) return false;
    const writes = this.writesOf(name, k);
    if (!this.isWrittenIn(writes, loop)) return true;
    // set anew before `k` in every iteration, from fixed parts only
    const last = this.lastBefore(writes, k, loop.start);
    if (!last || last.op === '?' || !this.runsBefore(last, k) || !this.isFixed(last.from, last.to, loop, steps + 1)) return false;
    return last.op === '=' || this.isFixedName(name, last.at, loop, steps + 1);
  }

  /** The expression from `from` up to `to` has the same value on every iteration of `loop`. */
  isFixed(from: number, to: number, loop: Region, steps = 0): boolean {
    for (let k = from; k < to; k++) {
      if (--this.budget < 0) return false;
      const w = this.word(k);
      if (this.is(k, '(')) {
        const callee = this.word(k - 1);
        const isCall = k > from && (callee !== '' || this.is(k - 1, ')') || this.is(k - 1, ']'));
        if (isCall && !PURE_CALLS.has(callee)) return false;
      }
      if (!w || this.isProperty(k) || VALUE_WORDS.has(w) || PURE_CALLS.has(w)) continue;
      if (w === 'function' || w === 'new' || this.isArrow(k + 1) || (this.is(k + 1, ':') && !this.is(k - 1, '?'))) return false;
      if (!this.isFixedName(w, k, loop, steps)) return false;
    }
    return to > from;
  }

  /** The text of the expression from `from` up to `to`, as far as it is known. */
  textOf(from: number, to: number, steps = 0): SqlText {
    if (steps > MAX_STEPS || --this.budget < 0) return UNKNOWN;
    let value = '';
    let exact = true;
    let k = from;
    while (k < to) {
      let end = k;
      while (end < to && !this.is(end, '+')) end = this.match[end] > end ? this.match[end] + 1 : end + 1;
      const part = this.partText(k, end, steps);
      value += part.value;
      exact &&= part.exact;
      if (value.length > MAX_TEXT) return { value: value.slice(0, MAX_TEXT), exact: false };
      k = end + 1;
    }
    return { value, exact };
  }

  private partText(from: number, to: number, steps: number): SqlText {
    const t = this.tokens[from];
    if (to - from !== 1) {
      if (this.is(from, '(') && this.match[from] === to - 1) return this.textOf(from + 1, to - 1, steps + 1);
      // the start of a template literal with substitutions, or of `'…'.concat(…)`
      if (t?.kind === 'literal' && /^["'`]/.test(t.text)) return { value: `${this.literalText(t)}\ufffd`, exact: false };
      if (this.is(from, '[') && this.tokens[from + 1]?.kind === 'literal') return { value: `${this.literalText(this.tokens[from + 1])}\ufffd`, exact: false };
      return UNKNOWN;
    }
    if (t.kind === 'literal') return /^["'`]/.test(t.text) ? { value: this.literalText(t), exact: true } : { value: t.text, exact: true };
    if (t.kind !== 'word') return UNKNOWN;
    return this.nameText(t.text, from, steps);
  }

  private nameText(name: string, k: number, steps: number): SqlText {
    if (steps > MAX_STEPS) return UNKNOWN;
    const writes = this.writesOf(name, k);
    // a constant may stand after the function that uses it
    const last = this.lastBefore(writes, k) ?? (writes.length === 1 && writes[0].at > k ? writes[0] : undefined);
    if (!last || last.op === '?') return UNKNOWN;
    const value = this.textOf(last.from, last.to, steps + 1);
    const exact = value.exact && (writes.length === 1 || this.runsBefore(last, k));
    if (last.op === '=') return { value: value.value, exact };
    const before = this.nameText(name, last.at, steps + 1);
    return { value: before.value + value.value, exact: exact && before.exact };
  }

  private literalText(t: JsToken): string {
    const end = t.text.endsWith('${') ? t.end - 2 : t.end - 1;
    return end > t.start ? decodeStringArgument(this.text, [[t.start + 1, end]]).value : '';
  }

  /**
   * The call of `prepareStatement` that makes the statement that the call at `k` (`<statement>.executeUpdate()`) runs:
   * the index of its `(`; `undefined` when it is not in the file; -1 when the statement is another one on every iteration.
   */
  preparedBy(k: number, loop: Region): number | undefined | -1 {
    const first = this.chainStart(k - 2);
    const direct = this.prepareCallIn(first, k - 1);
    if (direct >= 0) return direct;
    if (!this.word(first)) return -1;
    if (this.word(first) !== 'this' && k - 1 - first === 1) {
      const writes = this.writesOf(this.word(first), first);
      const inside = this.isWrittenIn(writes, loop);
      if (loop.vars.has(this.word(first))) return -1;
      const last = this.lastBefore(writes, k, loop.start);
      if (inside && (!last || !this.runsBefore(last, k))) return -1;
      const write = last ?? this.lastBefore(writes, k) ?? (writes.length === 1 ? writes[0] : undefined);
      if (!write) return undefined;
      const call = write.op === '=' ? this.prepareCallIn(write.from, write.to) : -1;
      return call >= 0 ? call : inside ? -1 : undefined;
    }
    return this.isFixed(first, k - 1, loop) ? undefined : -1;
  }

  /** The `(` of the `prepareStatement` call that ends the expression from `from` up to `to`, or -1. */
  private prepareCallIn(from: number, to: number): number {
    let end = to - 1;
    while (this.is(end, ')') && this.match[end] >= from) {
      const open = this.match[end];
      if (/^prepare(Statement|Call)$/.test(this.word(open - 1))) return open;
      if (this.word(open - 1) && this.word(open - 1) !== 'await') return -1;
      end--; // `(await conn.prepareStatement(sql))`
    }
    return -1;
  }

  /** The argument from `from` up to `to` holds several rows: `[[…], …]`, a part of an array, or a name that is filled as an array. */
  isRows(from: number, to: number): boolean {
    if (this.is(from, '[')) return this.is(from + 1, '[');
    if (to - from !== 1 || !this.word(from)) return this.word(from) !== '' && this.is(to - 1, ')') && /^(splice|slice|map|filter)$/.test(this.word(this.match[to - 1] - 1));
    return this.writesOf(this.word(from), from).some((w) => (w.op === '?' && MUTATORS.has(this.word(w.at + 2))) || (w.op === '=' && this.is(w.from, '[') && (this.is(w.from + 1, '[') || this.is(w.from + 1, ']'))));
  }

  /** `...row` */
  isSpread(k: number): boolean {
    return this.is(k, '.') && this.is(k + 1, '.');
  }

  /** The code leaves `loop` right after the token `k`, so `k` runs once: `return` before it, or an exit after it. */
  leaves(k: number, loop: Region, regions: readonly Region[]): boolean {
    const callback = loop.kind === 'callback';
    let at = k;
    // the loops and `switch` blocks between `k` and `loop`, which a `break` leaves
    const inner = regions.filter((r) => r !== loop && r.kind === 'loop' && r.start >= loop.start && r.end <= loop.end && r.start <= k && k <= r.end);
    for (;;) {
      const open = this.parent[at];
      const outside = open < loop.start;
      const floor = outside ? loop.start : open + 1;
      if (!callback) {
        for (let i = at - 1; i >= floor && !this.is(i, ';') && !this.is(i, '}') && !this.is(i, '{'); i--) {
          if (this.match[i] >= 0 && this.match[i] < i) i = this.match[i];
          else if ((this.word(i) === 'return' || this.word(i) === 'throw') && !this.isProperty(i)) return true;
        }
      }
      if (outside) return false;
      if (this.is(open, '{')) {
        const isSwitch = this.is(open - 1, ')') && this.word(this.match[open - 1] - 1) === 'switch';
        const exits = this.exitsOf(open);
        // the exits are in the order of the text: skip those before
        let low = 0;
        let high = exits.length;
        while (low < high) {
          const mid = (low + high) >> 1;
          if (exits[mid] <= at) low = mid + 1;
          else high = mid;
        }
        const w = this.word(exits[low] ?? -1);
        if (w === 'throw' || (w === 'return' && !callback)) return true;
        if (w === 'continue') return false;
        if (w === 'break' && !isSwitch && !inner.some((r) => r.start <= open && open <= r.end) && !this.inSwitch(open, loop)) return true;
      }
      at = open;
    }
  }

  /** The words that leave the block with the `{` at `open`, or start a branch of a `switch`, at the start of its own statements. */
  private exitsOf(open: number): number[] {
    let exits = this.blockExits.get(open);
    if (!exits) {
      exits = [];
      for (let i = open + 1; i < this.match[open]; i++) {
        if (this.match[i] > i) i = this.match[i];
        else if (EXITS.has(this.word(i)) && (this.is(i - 1, ';') || this.is(i - 1, '{') || this.is(i - 1, '}') || this.endsBefore(i))) exits.push(i);
      }
      this.blockExits.set(open, exits);
    }
    return exits;
  }

  /** A `switch` block inside `loop` is around the block at `open`. */
  private inSwitch(open: number, loop: Region): boolean {
    for (let p = this.parent[open]; p >= loop.start; p = this.parent[p]) if (this.is(p, '{') && this.is(p - 1, ')') && this.word(this.match[p - 1] - 1) === 'switch') return true;
    return false;
  }

  /** The `(` of the call when the token `k` is the name of a called method, or -1. */
  callOf(k: number): number {
    this.budget = MAX_WORK;
    return this.isProperty(k) && this.is(k + 1, '(') && this.match[k + 1] > 0 ? k + 1 : -1;
  }

  /** The first token of the called method chain that ends with the name at `k`. */
  startOf(k: number): number {
    return this.tokens[this.chainStart(k)].start;
  }

  endOf(open: number): number {
    return this.tokens[this.match[open]].end;
  }
}

/** The first word of a statement in capitals, past comments and opening parentheses; `''` when it is not known. */
function verbOf(sql: string): string {
  return /^(?:\s|\(|--[^\n]*\n|\/\*[\s\S]*?\*\/)*([A-Za-z]+)(?![\w\ufffd])/.exec(sql)?.[1].toUpperCase() ?? '';
}

function placeholders(sql: string): number {
  return sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"/g, '').split('?').length - 1;
}

/** `HANA-PERF-201` to `HANA-PERF-203` (performance-rules.md §10). */
export function analyzeXsjsPerformance(text: string, tokens: readonly JsToken[] = scanJsTokens(text)): AnalyzerDiagnostic[] {
  // every rule needs one of these calls in a loop
  if (!/\b(?:prepareStatement|prepareCall|executeQuery|executeUpdate|execute)\b/.test(text) || !/\b(?:for|while|do|forEach|map)\b/.test(text)) return [];
  const code = new XsjsCode(text, tokens);
  const regions = code.regions();
  const out: AnalyzerDiagnostic[] = [];
  const active: Region[] = [];
  let next = 0;
  const push = (ruleId: string, severity: AnalyzerDiagnostic['severity'], message: string, k: number, open: number): void => {
    out.push({ ruleId, category: 'performance', severity, message, start: code.startOf(k), end: code.endOf(open), fixes: [] });
  };
  for (let k = 0; k < code.tokens.length; k++) {
    while (next < regions.length && regions[next].start <= k) active.push(regions[next++]);
    while (active.length > 0 && active[active.length - 1].end < k) active.pop();
    const method = code.tokens[k].kind === 'word' ? code.tokens[k].text : '';
    if (!/^(?:prepareStatement|prepareCall|executeQuery|executeUpdate|execute)$/.test(method)) continue;
    const open = code.callOf(k);
    if (open < 0) continue;
    // the loops around the call, up to the function that holds it
    const loops: Region[] = [];
    for (let i = active.length - 1; i >= 0 && active[i].kind !== 'function'; i--) if (active[i].end >= k) loops.push(active[i]);
    const args = code.args(open);
    for (const loop of loops) {
      if (loop.few || code.leaves(k, loop, regions)) continue;
      if (method === 'prepareStatement' || method === 'prepareCall') {
        if (args.length === 0 || !code.isFixed(args[0].from, args[0].to, loop)) continue;
        push('HANA-PERF-201', 'information', 'This statement is prepared again on every iteration, but its text stays the same. Prepare it once before the loop.', k, open);
        break;
      }
      let sql: SqlText = UNKNOWN;
      const prepared = args.length === 0;
      if (prepared) {
        const call = code.preparedBy(k, loop);
        if (call === -1) continue;
        if (call !== undefined) {
          const statement = code.args(call)[0];
          if (!statement || !code.isFixed(statement.from, statement.to, loop)) continue;
          sql = code.textOf(statement.from, statement.to);
        }
      } else {
        if (!code.isFixed(args[0].from, args[0].to, loop)) continue;
        sql = code.textOf(args[0].from, args[0].to);
      }
      const verb = verbOf(sql.value);
      if (DML_WRITE_KEYWORDS.has(verb) || (verb === '' && method === 'executeUpdate')) {
        const marks = placeholders(sql.value);
        if (sql.exact && marks === 0) break;
        if (args.length === 2 && !code.isSpread(args[1].from) && ((sql.exact && marks > 1) || code.isRows(args[1].from, args[1].to))) break;
        push(
          'HANA-PERF-202',
          'warning',
          `This ${verb || 'statement'} runs once for every iteration, each time with its own request to the database. ${
            prepared ? 'Collect the rows with setBatchSize() and addBatch(), and run executeBatch() once after the loop.' : 'Collect the rows in an array of arrays, and pass it to one executeUpdate() after the loop.'
          }`,
          k,
          open
        );
        break;
      }
      if (verb === 'SELECT' || verb === 'WITH' || (verb === '' && method === 'executeQuery')) {
        push('HANA-PERF-203', 'information', 'This query runs once for every iteration, each time with its own request to the database. Read the rows with one query before the loop.', k, open);
        break;
      }
    }
  }
  return out;
}
