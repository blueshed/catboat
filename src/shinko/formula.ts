// Copied from blueshed/shinko src/formula.ts at 915f4fd (v0.13.0 and after), its imports given .ts for catboat's bundler; keep in step by hand
/**
 * Shinko formulas: a small expression language, and nothing else.
 *
 * A formula is data, and it may come to run on a peer for someone else, so it
 * is not JavaScript: it is a pure expression that can only look at the values
 * it names, and can't reach the host, the clock, the network or anything else.
 * It looks like the JavaScript you would write in a spreadsheet cell:
 *
 *   {/alice/invites}.length * {~/perHead}
 *   ({/alice/invites} ?? []).filter((g) => g !== "Dan").length
 *   Object.values({/*\/rsvp}).filter((r) => r === "yes").length
 *
 * References. {/a/b}, {./b} and {../b} (and {~/b}, for a person) are read
 * from the document; a { that doesn't begin one is an object literal.
 * Text inside a string is never a reference.
 *
 * Values. Numbers, strings, true, false, null, undefined, lists [a, ...b] and
 * objects { k: v, ...o }. Objects are read by their own keys only.
 *
 * Operators. + - * / % ** == != === !== < <= > >= && || ?? ! typeof, a ? b : c,
 * a.b, a?.b, a[i], and calls. There is no assignment and no mutation.
 *   + adds numbers or joins text; the others need numbers; < > need two
 *     numbers or two strings.
 *   == and === are the same and compare values, not identity: two lists with
 *     the same things in them are equal.
 *   A number that isn't finite (1 / 0) is an error, not NaN or Infinity.
 *
 * Functions. (x) => expr, and no others: no function or class, no this, no
 * new, no await, no throw, no let. A parameter can take a list or an object
 * apart: ([k, v]) => ..., ({ a, b: x }) => ..., and patterns inside patterns.
 *   a list pattern needs a list, an object pattern needs an object (and reads
 *     its own keys only, as a.b does); what isn't there is undefined.
 *   no defaults (a = 1), no rest (...r), no holes ([a, , b]), no computed
 *     keys, and a name is bound once in a parameter list.
 * What a formula can call is fixed:
 *   lists    map filter find findIndex some every reduce flatMap includes indexOf
 *            join slice concat flat at reverse sort toSorted toReversed
 *            (none of them change the list: reverse and sort return a copy)
 *   text     toUpperCase toLowerCase trim split includes startsWith endsWith
 *            indexOf slice substring at replace replaceAll padStart padEnd repeat
 *   numbers  toFixed
 *   Math     abs ceil floor round trunc sign sqrt cbrt pow min max log log2 log10
 *            exp sin cos tan atan atan2 hypot, PI, E   (nothing random)
 *   Object   keys values entries fromEntries assign
 *   also     Array.isArray Number.isInteger Number String Boolean parseInt
 *            parseFloat, and error("why") to fail on purpose.
 *   host     what the host gives run() as `functions` (sum, days): found after
 *            all of the above, which it can't replace, and given plain values.
 *
 * Bounds. A formula is at most MAX_SOURCE characters, does at most MAX_STEPS
 * steps, nests calls at most MAX_CALLS deep and makes nothing bigger than
 * MAX_SIZE: past those it fails with an error rather than running on.
 *
 * Result. run() gives JSON or undefined (no value); anything else (a
 * function, NaN, a hole in a list) is an error.
 *
 * Errors. A formula that can't be parsed is a syntax error, and check() finds
 * it without running anything, so it can be refused when it is defined. One
 * that parses but fails when it runs (a bad value, too much work) is another
 * matter: run() says why, and it is kept.
 */

export type Json = unknown;

/**
 * A function of the host's own that a formula may call by name (`sum`, `days`), given to run().
 * It is given plain values (never a function, so it can't call back into the formula), a step
 * for each, and gives back JSON, or undefined for no value; what it throws fails the formula,
 * with its message. Pure, and synchronous: the language promises a formula nothing else.
 */
export type HostFunction = (args: Json[]) => Json;

/** Why a formula failed: it is recorded, and the value stays as it last was. */
export class FormulaError extends Error {}

export const MAX_SOURCE = 10_000;
export const MAX_STEPS = 1_000_000;
export const MAX_CALLS = 64;
export const MAX_SIZE = 1_000_000;
const MAX_NEST = 200;

const fail = (message: string): never => {
  throw new FormulaError(message);
};

// ── tokens ──────────────────────────────────────────────────────────────────

type Token =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "id"; v: string }
  | { t: "ref"; v: string; start: number; end: number }
  | { t: "p"; v: string }
  | { t: "eof" };

const PUNCT = ["...", "===", "!==", "**", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "=>"];
const SINGLE = "+-*/%<>!?:.,()[]{}="; // (a lone = is never valid, but a parameter's default value can be named as one)
const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", "0": "\0" };

/** Tokens up to the first thing that isn't one (then `error` says why). */
function tokenize(src: string, personal: boolean): { tokens: Token[]; error?: FormulaError } {
  const tokens: Token[] = [];
  // Sticky regexes remember where they last matched, so each call makes its own: nothing is shared between calls.
  const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
  const IDENT = /[A-Za-z_$][A-Za-z0-9_$]*/y;
  const ref = personal ? /\{((?:[~/]|\.\.?\/)[^{}]*)\}/y : /\{((?:\/|\.\.?\/)[^{}]*)\}/y;
  let i = 0;
  try {
    while (i < src.length) {
      const c = src[i]!;
      if (/\s/.test(c)) {
        i++;
        continue;
      }
      if (c === "{") {
        ref.lastIndex = i;
        const m = ref.exec(src);
        if (m) {
          tokens.push({ t: "ref", v: m[1]!, start: i, end: i + m[0].length });
          i += m[0].length;
          continue;
        }
      }
      if (c === '"' || c === "'") {
        let out = "";
        i++;
        for (;;) {
          if (i >= src.length) fail("syntax error: unterminated string");
          const d = src[i++]!;
          if (d === c) break;
          if (d === "\n") fail("syntax error: unterminated string");
          if (d !== "\\") {
            out += d;
            continue;
          }
          const e = src[i++];
          if (e === "u") {
            const hex = src.slice(i, i + 4);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail("syntax error: bad \\u escape");
            out += String.fromCharCode(parseInt(hex, 16));
            i += 4;
          } else if (e === undefined) fail("syntax error: unterminated string");
          else out += ESCAPES[e] ?? e;
        }
        tokens.push({ t: "str", v: out });
        continue;
      }
      NUMBER.lastIndex = i;
      const num = /[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? "")) ? NUMBER.exec(src) : null;
      if (num) {
        tokens.push({ t: "num", v: Number(num[0]) });
        i += num[0].length;
        continue;
      }
      IDENT.lastIndex = i;
      const id = IDENT.exec(src);
      if (id) {
        tokens.push({ t: "id", v: id[0] });
        i += id[0].length;
        continue;
      }
      const punct = PUNCT.find((p) => src.startsWith(p, i) && !(p === "?." && /[0-9]/.test(src[i + 2] ?? "")));
      if (punct) {
        tokens.push({ t: "p", v: punct });
        i += punct.length;
        continue;
      }
      if (SINGLE.includes(c)) {
        tokens.push({ t: "p", v: c });
        i++;
        continue;
      }
      fail(`syntax error: unexpected ${JSON.stringify(c)}`);
    }
  } catch (e) {
    return { tokens, error: e as FormulaError };
  }
  tokens.push({ t: "eof" });
  return { tokens };
}

/** Where a formula's references are: as written, not inside strings. `personal` also allows {~/x}. */
export function refs(fn: string, personal = false): { ref: string; start: number; end: number }[] {
  if (fn.length > MAX_SOURCE) return [];
  const key = `${personal ? "p" : "a"}${fn}`;
  let found = scanned.get(key);
  if (!found) {
    found = [];
    for (const t of tokenize(fn, personal).tokens)
      if (t.t === "ref") found.push({ ref: t.v, start: t.start, end: t.end });
    if (scanned.size >= 500) scanned.clear();
    scanned.set(key, found);
  }
  return found;
}

const scanned = new Map<string, { ref: string; start: number; end: number }[]>();

// ── syntax ──────────────────────────────────────────────────────────────────

type Node =
  | { t: "lit"; v: Json }
  | { t: "ref"; ref: string }
  | { t: "id"; name: string }
  | { t: "arr"; items: Item[] }
  | { t: "obj"; props: ({ key: string; value: Node } | { spread: Node })[] }
  | { t: "un"; op: string; arg: Node }
  | { t: "bin"; op: string; l: Node; r: Node }
  | { t: "logic"; op: string; l: Node; r: Node }
  | { t: "cond"; test: Node; a: Node; b: Node }
  | { t: "member"; obj: Node; key: string | Node; optional: boolean }
  | { t: "call"; callee: Node; args: Item[]; optional: boolean }
  | { t: "arrow"; params: Pattern[]; body: Node };

type Item = Node | { spread: Node };

/** What a parameter binds: a name, or the names inside a list or an object it takes apart. */
type Pattern = { name: string } | { list: Pattern[] } | { object: { key: string; to: Pattern }[] };

const PREC: Record<string, number> = {
  "??": 1,
  "||": 2,
  "&&": 3,
  "==": 4,
  "!=": 4,
  "===": 4,
  "!==": 4,
  "<": 5,
  "<=": 5,
  ">": 5,
  ">=": 5,
  "+": 6,
  "-": 6,
  "*": 7,
  "/": 7,
  "%": 7,
  "**": 8,
};

const REST = "syntax error: rest (...) isn't supported in parameters";

const UNSUPPORTED = new Set(
  (
    "new function class this await async yield var let const return if else for while do switch case break " +
    "continue throw try catch finally import export delete void in of with super"
  ).split(" "),
);

class Parser {
  i = 0;
  depth = 0;
  constructor(readonly toks: Token[]) {}

  peek(): Token {
    return this.toks[this.i]!;
  }
  next(): Token {
    return this.toks[this.i++]!;
  }
  isP(v: string) {
    const t = this.peek();
    return t.t === "p" && t.v === v;
  }
  eatP(v: string) {
    if (!this.isP(v)) return false;
    this.i++;
    return true;
  }
  expectP(v: string) {
    if (!this.eatP(v)) fail(`syntax error: expected ${v} but found ${this.describe()}`);
  }
  describe() {
    const t = this.peek();
    if (t.t === "p" && t.v === "=") return '"=" (there is no assignment: to compare, use ===)';
    return t.t === "eof" ? "end of formula" : t.t === "ref" ? "a reference" : JSON.stringify("v" in t ? t.v : "?");
  }
  enter() {
    if (++this.depth > MAX_NEST) fail("syntax error: nested too deeply");
  }
  leave() {
    this.depth--;
  }

  program(): Node {
    const node = this.expr();
    if (this.peek().t !== "eof") fail(`syntax error: unexpected ${this.describe()}`);
    return node;
  }

  expr(): Node {
    this.enter();
    try {
      const t = this.peek();
      const after = this.toks[this.i + 1];
      if (t.t === "id" && after?.t === "p" && after.v === "=>") {
        this.i += 2;
        return { t: "arrow", params: [{ name: this.param(t.v, new Set()) }], body: this.expr() };
      }
      if (this.isP("(") && this.arrowAhead()) {
        this.i++;
        const params = this.params();
        this.expectP("=>");
        return { t: "arrow", params, body: this.expr() };
      }
      const test = this.binary(0);
      if (!this.eatP("?")) return test;
      const a = this.expr();
      this.expectP(":");
      return { t: "cond", test, a, b: this.expr() };
    } finally {
      this.leave();
    }
  }

  /** A name a parameter list binds: not one the language keeps, and not one it has bound already. */
  param(name: string, seen: Set<string>) {
    if (UNSUPPORTED.has(name)) fail(`syntax error: ${name} can't be a name`);
    if (seen.has(name)) fail(`syntax error: ${name} is bound twice in one parameter list`);
    seen.add(name);
    return name;
  }

  /** Parameters, up to and including the ). */
  params(): Pattern[] {
    const params: Pattern[] = [];
    const seen = new Set<string>();
    while (!this.isP(")")) {
      params.push(this.pattern(seen));
      if (!this.eatP(",")) break;
    }
    this.expectP(")");
    return params;
  }

  /** One parameter: a name, or a list [a, b] or an object { a, b: c } to take apart, whose parts are patterns too. */
  pattern(seen: Set<string>): Pattern {
    this.enter();
    try {
      const t = this.next();
      let pattern: Pattern;
      if (t.t === "id") pattern = { name: this.param(t.v, seen) };
      else if (t.t === "p" && t.v === "[") pattern = { list: this.listPattern(seen) };
      else if (t.t === "p" && t.v === "{") pattern = { object: this.objectPattern(seen) };
      else if (t.t === "p" && t.v === "...") return fail(REST);
      else return fail("syntax error: bad function parameter");
      this.noDefault();
      return pattern;
    } finally {
      this.leave();
    }
  }

  listPattern(seen: Set<string>): Pattern[] {
    const items: Pattern[] = [];
    while (!this.isP("]")) {
      if (this.isP(",")) fail("syntax error: holes aren't supported in a list pattern: name each element");
      items.push(this.pattern(seen));
      if (!this.eatP(",")) break;
    }
    this.expectP("]");
    return items;
  }

  objectPattern(seen: Set<string>): { key: string; to: Pattern }[] {
    const props: { key: string; to: Pattern }[] = [];
    while (!this.isP("}")) {
      if (this.isP("...")) fail(REST);
      if (this.isP("[")) fail("syntax error: computed keys ([k]: v) aren't supported in an object pattern");
      const k = this.next();
      if (k.t !== "id") return fail("syntax error: a key in an object pattern must be a name");
      if (this.eatP(":")) props.push({ key: k.v, to: this.pattern(seen) });
      else {
        props.push({ key: k.v, to: { name: this.param(k.v, seen) } });
        this.noDefault();
      }
      if (!this.eatP(",")) break;
    }
    this.expectP("}");
    return props;
  }

  noDefault() {
    if (this.isP("=")) fail("syntax error: default values (= ...) aren't supported in parameters");
  }

  /** Is the ( here the start of `(a, [b]) =>`? Find its ), and see whether => follows. */
  arrowAhead() {
    let depth = 0;
    for (let j = this.i; j < this.toks.length; j++) {
      const t = this.toks[j]!;
      if (t.t !== "p") continue;
      if (t.v === "(") depth++;
      else if (t.v === ")" && --depth === 0) return this.isArrow(j + 1);
    }
    return false;
  }
  isArrow(j: number) {
    const t = this.toks[j];
    return t?.t === "p" && t.v === "=>";
  }

  binary(min: number): Node {
    this.enter();
    try {
      let left = this.unary();
      for (;;) {
        const t = this.peek();
        if (t.t !== "p") break;
        const prec = PREC[t.v];
        if (prec === undefined || prec < min) break;
        this.i++;
        const right = this.binary(t.v === "**" ? prec : prec + 1);
        left =
          t.v === "&&" || t.v === "||" || t.v === "??"
            ? { t: "logic", op: t.v, l: left, r: right }
            : { t: "bin", op: t.v, l: left, r: right };
      }
      return left;
    } finally {
      this.leave();
    }
  }

  unary(): Node {
    const t = this.peek();
    if ((t.t === "p" && (t.v === "!" || t.v === "-" || t.v === "+")) || (t.t === "id" && t.v === "typeof")) {
      this.enter();
      try {
        this.i++;
        return { t: "un", op: t.v, arg: this.unary() };
      } finally {
        this.leave();
      }
    }
    return this.postfix();
  }

  postfix(): Node {
    let e = this.primary();
    for (;;) {
      if (this.eatP(".")) e = { t: "member", obj: e, key: this.name(), optional: false };
      else if (this.eatP("?.")) {
        if (this.isP("(")) e = { t: "call", callee: e, args: this.args(), optional: true };
        else if (this.eatP("[")) e = { t: "member", obj: e, key: this.bracket(), optional: true };
        else e = { t: "member", obj: e, key: this.name(), optional: true };
      } else if (this.eatP("[")) e = { t: "member", obj: e, key: this.bracket(), optional: false };
      else if (this.isP("(")) e = { t: "call", callee: e, args: this.args(), optional: false };
      else return e;
    }
  }

  name(): string {
    const t = this.next();
    if (t.t !== "id") fail("syntax error: expected a name after .");
    return (t as { v: string }).v;
  }

  bracket(): Node {
    const key = this.expr();
    this.expectP("]");
    return key;
  }

  args(): Item[] {
    this.expectP("(");
    const items = this.items(")");
    return items;
  }

  /** Comma separated expressions or ...spreads, up to and including the closer. */
  items(close: string): Item[] {
    const items: Item[] = [];
    while (!this.isP(close)) {
      items.push(this.eatP("...") ? { spread: this.expr() } : this.expr());
      if (!this.eatP(",")) break;
    }
    this.expectP(close);
    return items;
  }

  primary(): Node {
    const t = this.next();
    switch (t.t) {
      case "num":
      case "str":
        return { t: "lit", v: t.v };
      case "ref":
        return { t: "ref", ref: t.v };
      case "id":
        if (t.v === "true") return { t: "lit", v: true };
        if (t.v === "false") return { t: "lit", v: false };
        if (t.v === "null") return { t: "lit", v: null };
        if (t.v === "undefined") return { t: "lit", v: undefined };
        if (UNSUPPORTED.has(t.v)) fail(`${t.v} is not supported in a formula`);
        return { t: "id", name: t.v };
      case "p":
        if (t.v === "(") {
          this.enter();
          try {
            const e = this.expr();
            this.expectP(")");
            return e;
          } finally {
            this.leave();
          }
        }
        if (t.v === "[") {
          this.enter();
          try {
            return { t: "arr", items: this.items("]") };
          } finally {
            this.leave();
          }
        }
        if (t.v === "{") return this.object();
    }
    this.i--;
    return fail(`syntax error: unexpected ${this.describe()}`);
  }

  object(): Node {
    this.enter();
    try {
      const props: ({ key: string; value: Node } | { spread: Node })[] = [];
      while (!this.isP("}")) {
        if (this.eatP("...")) props.push({ spread: this.expr() });
        else {
          const k = this.next();
          if (k.t !== "id" && k.t !== "str" && k.t !== "num") fail("syntax error: bad object key");
          this.expectP(":");
          props.push({ key: String((k as { v: unknown }).v), value: this.expr() });
        }
        if (!this.eatP(",")) break;
      }
      this.expectP("}");
      return { t: "obj", props };
    } finally {
      this.leave();
    }
  }
}

const parsed = new Map<string, Node | FormulaError>();

function parse(fn: string): Node {
  let hit = parsed.get(fn);
  if (hit === undefined) {
    try {
      if (fn.length > MAX_SOURCE) fail(`a formula is at most ${MAX_SOURCE} characters`);
      const { tokens, error } = tokenize(fn, false);
      if (error) throw error;
      hit = new Parser(tokens).program();
    } catch (e) {
      hit = e instanceof FormulaError ? e : new FormulaError(String(e));
    }
    if (parsed.size >= 500) parsed.clear();
    parsed.set(fn, hit);
  }
  if (hit instanceof FormulaError) throw hit;
  return hit;
}

/** Throws what a run would throw if the formula can't be parsed. Runs nothing, and reads nothing. */
export function check(fn: string): void {
  parse(fn);
}

// ── values ──────────────────────────────────────────────────────────────────

type Value = any;

/** (x) => expr, with the scope it was made in. */
class Closure {
  constructor(
    readonly params: Pattern[],
    readonly body: Node,
    readonly scope: Scope,
  ) {}
}

/** Something a formula may call: a global, or a member of Math, Object and so on. */
class Builtin {
  constructor(
    readonly fn: (args: Value[], ctx: Ctx) => Value,
    readonly members?: Map<string, Value>,
  ) {}
}

type Scope = { vars: Map<string, Value>; parent?: Scope };

type Ctx = {
  call(f: Value, args: Value[]): Value;
  charge(n: number): void;
};

type Method = (self: any, args: Value[], ctx: Ctx) => Value;

const kindOf = (v: Value): string =>
  v === undefined
    ? "undefined"
    : v === null
      ? "null"
      : Array.isArray(v)
        ? "list"
        : v instanceof Closure || v instanceof Builtin
          ? "function"
          : typeof v === "object"
            ? "object"
            : typeof v === "number"
              ? "number"
              : typeof v === "string"
                ? "text"
                : "boolean";

const isPlain = (v: Value) =>
  v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Closure) && !(v instanceof Builtin);

/** Set an own property, even one called __proto__. */
const setOwn = (o: object, key: string, value: Value) =>
  Object.defineProperty(o, key, { value, enumerable: true, writable: true, configurable: true });

const num = (v: Value, what = "a number"): number =>
  typeof v === "number" ? v : fail(`expected ${what}, not ${kindOf(v)}`);
const int = (v: Value): number => (Number.isInteger(v) ? v : fail(`expected a whole number, not ${kindOf(v)}`));
const text = (v: Value, what = "text"): string =>
  typeof v === "string" ? v : fail(`expected ${what}, not ${kindOf(v)}`);
const list = (v: Value): Value[] => (Array.isArray(v) ? v : fail(`expected a list, not ${kindOf(v)}`));
const finite = (n: number): number => (Number.isFinite(n) ? n : fail("not a finite number"));
const size = (n: number) => (n > MAX_SIZE ? fail("that would be too big") : n);
const sized = <T extends { length: number }>(v: T): T => (v.length > MAX_SIZE ? fail("that would be too big") : v);

/** A list index written as a number, or as text like "2"; anything else isn't one. */
const indexKey = (key: Value): number | undefined =>
  typeof key === "number"
    ? Number.isInteger(key) && key >= 0
      ? key
      : undefined
    : typeof key === "string" && /^(0|[1-9]\d*)$/.test(key)
      ? Number(key)
      : undefined;

const typeName = (v: Value) =>
  v === undefined
    ? "undefined"
    : v instanceof Closure || v instanceof Builtin
      ? "function"
      : v === null || typeof v === "object"
        ? "object"
        : typeof v;

/** Equal by value, not identity. */
function same(a: Value, b: Value, ctx: Ctx): boolean {
  ctx.charge(1);
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i], ctx));
  if (isPlain(a) && isPlain(b)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && same(a[k], b[k], ctx));
  }
  return false;
}

const truthy = (v: Value) => !!v;

/** Text, a number or true/false as part of a longer text. */
const piece = (v: Value): string =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean"
    ? String(v)
    : fail(`can't put ${kindOf(v)} into text`);

/** Like piece, but null and undefined are empty (as in join). */
const plainText = (v: Value): string =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean"
    ? String(v)
    : v === null || v === undefined
      ? ""
      : fail(`can't put ${kindOf(v)} into text`);

const cmp = (a: Value, b: Value): number =>
  typeof a === "number" && typeof b === "number"
    ? a - b
    : typeof a === "string" && typeof b === "string"
      ? a < b
        ? -1
        : a > b
          ? 1
          : 0
      : fail(`can't compare ${kindOf(a)} with ${kindOf(b)}`);

const index = (v: Value, len: number): number | undefined => {
  const i = int(v);
  const at = i < 0 ? len + i : i;
  return at >= 0 && at < len ? at : undefined;
};

const LIST: Record<string, Method> = {
  map: (a, [f], c) => a.map((x: Value, i: number) => c.call(f, [x, i])),
  filter: (a, [f], c) => a.filter((x: Value, i: number) => truthy(c.call(f, [x, i]))),
  find: (a, [f], c) => a.find((x: Value, i: number) => truthy(c.call(f, [x, i]))),
  findIndex: (a, [f], c) => a.findIndex((x: Value, i: number) => truthy(c.call(f, [x, i]))),
  some: (a, [f], c) => a.some((x: Value, i: number) => truthy(c.call(f, [x, i]))),
  every: (a, [f], c) => a.every((x: Value, i: number) => truthy(c.call(f, [x, i]))),
  flatMap: (a, [f], c) =>
    a.flatMap((x: Value, i: number) => {
      const r = c.call(f, [x, i]);
      return Array.isArray(r) ? r : [r];
    }),
  reduce: (a, args, c) => {
    if (args.length > 1) return a.reduce((acc: Value, x: Value, i: number) => c.call(args[0], [acc, x, i]), args[1]);
    if (a.length === 0) fail("reduce of an empty list needs a starting value");
    return a.reduce((acc: Value, x: Value, i: number) => c.call(args[0], [acc, x, i]));
  },
  includes: (a, [x], c) => a.some((y: Value) => same(x, y, c)),
  indexOf: (a, [x], c) => a.findIndex((y: Value) => same(x, y, c)),
  join: (a, [sep = ","], c) => (c.charge(a.length), sized(a.map(plainText).join(text(sep)))),
  slice: (a, [from, to], c) => {
    c.charge(a.length);
    return a.slice(from === undefined ? 0 : int(from), to === undefined ? undefined : int(to));
  },
  concat: (a, args, c) => {
    const out = [...a];
    for (const x of args) (Array.isArray(x) ? out.push(...x) : out.push(x), size(out.length));
    c.charge(out.length);
    return out;
  },
  flat: (a, [depth = 1], c) => {
    c.charge(a.length);
    return a.flat(int(depth));
  },
  at: (a, [i]) => {
    const at = index(i, a.length);
    return at === undefined ? undefined : a[at];
  },
  reverse: (a, _, c) => {
    c.charge(a.length);
    return [...a].reverse();
  },
  toReversed: (a, _, c) => {
    c.charge(a.length);
    return [...a].reverse();
  },
  sort: (a, [f], c) => {
    c.charge(a.length * 4);
    return [...a].sort(f === undefined ? cmp : (x, y) => num(c.call(f, [x, y])));
  },
  toSorted: (a, [f], c) => {
    c.charge(a.length * 4);
    return [...a].sort(f === undefined ? cmp : (x, y) => num(c.call(f, [x, y])));
  },
};

const TEXT: Record<string, Method> = {
  toUpperCase: (s) => s.toUpperCase(),
  toLowerCase: (s) => s.toLowerCase(),
  trim: (s) => s.trim(),
  trimStart: (s) => s.trimStart(),
  trimEnd: (s) => s.trimEnd(),
  split: (s, [sep, limit]) => s.split(text(sep, "text to split on"), limit === undefined ? undefined : int(limit)),
  includes: (s, [x]) => s.includes(text(x)),
  startsWith: (s, [x]) => s.startsWith(text(x)),
  endsWith: (s, [x]) => s.endsWith(text(x)),
  indexOf: (s, [x]) => s.indexOf(text(x)),
  slice: (s, [from, to]) => s.slice(from === undefined ? 0 : int(from), to === undefined ? undefined : int(to)),
  substring: (s, [from, to]) => s.substring(int(from), to === undefined ? undefined : int(to)),
  at: (s, [i]) => {
    const at = index(i, s.length);
    return at === undefined ? undefined : s[at];
  },
  replace: (s, [a, b]) => s.replace(text(a), () => text(b)),
  replaceAll: (s, [a, b]) => s.replaceAll(text(a), () => text(b)),
  padStart: (s, [n, pad = " "]) => s.padStart(size(int(n)), text(pad)),
  padEnd: (s, [n, pad = " "]) => s.padEnd(size(int(n)), text(pad)),
  repeat: (s, [n]) =>
    int(n) >= 0 ? s.repeat(size(int(n) * s.length) && int(n)) : fail("expected a count that is not negative"),
  concat: (s, args) => sized(s + args.map(piece).join("")),
  toString: (s: string) => s,
};

const NUMBER_METHODS: Record<string, Method> = {
  toFixed: (n, [digits = 0]) =>
    int(digits) >= 0 && int(digits) <= 20 ? n.toFixed(int(digits)) : fail("toFixed takes 0 to 20 digits"),
  toString: (n: number) => String(n),
};

const METHODS = new Map<string, Record<string, Method>>([
  ["list", LIST],
  ["text", TEXT],
  ["number", NUMBER_METHODS],
]);

const math = (fn: (...n: number[]) => number) => new Builtin((args) => finite(fn(...args.map((a) => num(a)))));

const MATH = new Map<string, Value>([
  ...Object.entries({
    abs: Math.abs,
    ceil: Math.ceil,
    floor: Math.floor,
    round: Math.round,
    trunc: Math.trunc,
    sign: Math.sign,
    sqrt: Math.sqrt,
    cbrt: Math.cbrt,
    pow: Math.pow,
    min: Math.min,
    max: Math.max,
    log: Math.log,
    log2: Math.log2,
    log10: Math.log10,
    exp: Math.exp,
    sin: Math.sin,
    cos: Math.cos,
    tan: Math.tan,
    atan: Math.atan,
    atan2: Math.atan2,
    hypot: Math.hypot,
  }).map(([name, f]) => [name, math(f)] as [string, Value]),
  ["PI", Math.PI],
  ["E", Math.E],
]);

const objectOf = (v: Value) => (isPlain(v) ? v : fail(`expected an object, not ${kindOf(v)}`));

const OBJECT = new Map<string, Value>([
  ["keys", new Builtin(([o], c) => (c.charge(1), Object.keys(objectOf(o))))],
  ["values", new Builtin(([o], c) => (c.charge(1), Object.values(objectOf(o))))],
  ["entries", new Builtin(([o], c) => (c.charge(1), Object.entries(objectOf(o))))],
  [
    "fromEntries",
    new Builtin(([entries], c) => {
      const out = {};
      for (const e of list(entries)) {
        c.charge(1);
        const [k, v] = list(e);
        if (typeof k !== "string" && typeof k !== "number") fail(`a key is text or a number, not ${kindOf(k)}`);
        setOwn(out, String(k), v);
      }
      return out;
    }),
  ],
  [
    "assign",
    new Builtin((objects, c) => {
      const out = {};
      for (const o of objects) {
        if (o === undefined || o === null) continue;
        for (const [k, v] of Object.entries(objectOf(o))) (c.charge(1), setOwn(out, k, v));
      }
      return out;
    }),
  ],
]);

const toNumber = (v: Value): number =>
  finite(
    typeof v === "number"
      ? v
      : typeof v === "string" || typeof v === "boolean" || v === null
        ? Number(v)
        : fail(`can't turn ${kindOf(v)} into a number`),
  );

const GLOBALS = new Map<string, Value>([
  ["Math", new Builtin(() => fail("Math is not a function"), MATH)],
  ["Object", new Builtin(() => fail("Object is not a function"), OBJECT)],
  [
    "Array",
    new Builtin(() => fail("Array is not a function"), new Map([["isArray", new Builtin(([v]) => Array.isArray(v))]])),
  ],
  ["Number", new Builtin(([v]) => toNumber(v), new Map([["isInteger", new Builtin(([v]) => Number.isInteger(v))]]))],
  ["String", new Builtin(([v]) => piece(v))],
  ["Boolean", new Builtin(([v]) => truthy(v))],
  ["parseInt", new Builtin(([s, radix]) => finite(parseInt(text(s), radix === undefined ? 10 : int(radix))))],
  ["parseFloat", new Builtin(([s]) => finite(parseFloat(text(s))))],
  ["error", new Builtin(([message]) => fail(plainText(message)))],
]);

/** The names a host function can't have: the language's own, which it never replaces. */
const OWN = new Set(["true", "false", "null", "undefined", "typeof", ...UNSUPPORTED, ...GLOBALS.keys()]);

/** What a host function is given, a step for each value in it (so a list of 10,000 is 10,000): plain values, never a function. */
const given = (name: string, v: Value, ctx: Ctx, depth = 0): void => {
  ctx.charge(1);
  if (depth > MAX_NEST) fail("that value is nested too deeply");
  if (v instanceof Closure || v instanceof Builtin) fail(`${name} can't be given a function`);
  if (Array.isArray(v)) for (const x of v) given(name, x, ctx, depth + 1);
  else if (isPlain(v)) for (const x of Object.values(v)) given(name, x, ctx, depth + 1);
};

/** What a host function gave back, checked as any value is and copied, a step for each value in it: JSON, or undefined for no value. */
const answered = (name: string, v: unknown, ctx: Ctx, depth = 0): Value => {
  ctx.charge(1);
  if (depth > MAX_NEST) fail("that value is nested too deeply");
  if (v === undefined || v === null || typeof v === "boolean") return v;
  if (typeof v === "number") return finite(v);
  if (typeof v === "string") return sized(v);
  if (Array.isArray(v))
    return Array.from(sized(v), (x, i) =>
      x === undefined ? fail(`${name} gave back no value at [${i}] in a list`) : answered(name, x, ctx, depth + 1),
    );
  const proto = Object.getPrototypeOf(v); // what is left is not null or undefined
  if (proto === Object.prototype || proto === null) {
    const out = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined) setOwn(out, k, answered(name, x, ctx, depth + 1));
    return out;
  }
  return fail(
    `${name} gave back something that isn't JSON (${typeof v === "object" ? "an object that isn't plain" : `a ${typeof v}`})`,
  );
};

/** The host's functions as the language calls them, each a Builtin. A name that is the language's own, or that a formula can't write, is the host's mistake, and refused. */
function hostFunctions(functions: Record<string, HostFunction>): Map<string, Builtin> {
  const host = new Map<string, Builtin>();
  for (const [name, f] of Object.entries(functions)) {
    if (OWN.has(name)) throw new Error(`a host function can't be called ${name}: the language has that name already`);
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name))
      throw new Error(`a host function is called by a name a formula can write, not ${JSON.stringify(name)}`);
    if (typeof f !== "function") throw new Error(`expected a function for ${name}, not ${kindOf(f)}`);
    host.set(
      name,
      new Builtin((args, ctx) => {
        for (const a of args) given(name, a, ctx);
        let out: unknown;
        try {
          out = f(args);
        } catch (e) {
          throw e instanceof FormulaError ? e : new FormulaError(e instanceof Error ? e.message : String(e));
        }
        return answered(name, out, ctx);
      }),
    );
  }
  return host;
}

// ── evaluation ──────────────────────────────────────────────────────────────

/** Where an a?.b chain stopped short: the whole chain is undefined. */
const SHORT = Symbol("short");

/**
 * Run a formula over its references' values; the result is JSON, or undefined for
 * "no value". It does at most `steps` steps of work (default MAX_STEPS): a host
 * that runs other people's formulas can hold them to less. `functions` are the
 * host's own (see HostFunction), found by name after the formula's own names and
 * the language's. One with a name the language has, or a name a formula can't
 * write, or that isn't a function, is refused with an Error: the host's mistake,
 * not the formula's.
 */
export function run(
  fn: string,
  lookup: (ref: string) => Json,
  { steps: most = MAX_STEPS, functions = {} }: { steps?: number; functions?: Record<string, HostFunction> } = {},
): Json {
  const host = hostFunctions(functions);
  const ast = parse(fn);
  let steps = 0;
  let calls = 0;

  const charge = (n: number) => {
    steps += n;
    if (steps > most) fail("that formula does too much work");
  };

  const ctx: Ctx = {
    charge,
    call(f, args) {
      if (f instanceof Builtin) return f.fn(args, ctx);
      if (!(f instanceof Closure)) return fail(`${kindOf(f)} is not a function`);
      if (++calls > MAX_CALLS) fail("that formula calls itself too deeply");
      try {
        const vars = new Map<string, Value>();
        f.params.forEach((p, i) => bind(p, args[i], vars));
        return ev(f.body, { vars, parent: f.scope });
      } finally {
        calls--;
      }
    },
  };

  const lookupVar = (name: string, scope: Scope | undefined): Value => {
    for (let s = scope; s; s = s.parent) if (s.vars.has(name)) return s.vars.get(name);
    if (GLOBALS.has(name)) return GLOBALS.get(name);
    if (host.has(name)) return host.get(name);
    return fail(`${name} is not defined`);
  };

  /** Give a parameter what it was called with, taking a list or an object apart (by its own keys) if it is a pattern. A step for each part. */
  const bind = (p: Pattern, v: Value, vars: Map<string, Value>): void => {
    charge(1);
    if ("name" in p) vars.set(p.name, v);
    else if ("list" in p) {
      if (!Array.isArray(v)) fail(`expected a list to take apart, not ${kindOf(v)}`);
      p.list.forEach((q, i) => bind(q, v[i], vars));
    } else {
      if (!isPlain(v)) fail(`expected an object to take apart, not ${kindOf(v)}`);
      for (const { key, to } of p.object) bind(to, Object.hasOwn(v, key) ? v[key] : undefined, vars);
    }
  };

  const spread = (items: Item[], scope: Scope | undefined): Value[] => {
    const out: Value[] = [];
    for (const item of items) {
      if ("spread" in item) {
        const v = ev(item.spread, scope);
        for (const x of list(v)) out.push(x);
        charge(list(v).length);
      } else out.push(ev(item, scope));
      size(out.length);
    }
    return out;
  };

  const read = (obj: Value, key: Value, optional: boolean): Value => {
    if (obj === undefined || obj === null) {
      if (optional) return SHORT;
      return fail(`can't read ${typeof key === "string" ? `.${key}` : "a value"} of ${kindOf(obj)}`);
    }
    if (Array.isArray(obj) || typeof obj === "string") {
      if (key === "length") return obj.length;
      const i = indexKey(key);
      return i === undefined ? undefined : obj[i];
    }
    if (obj instanceof Builtin) return obj.members?.get(String(key));
    if (obj instanceof Closure) return fail("can't read inside a function");
    if (isPlain(obj)) {
      if (typeof key !== "string" && typeof key !== "number") fail(`a key is text or a number, not ${kindOf(key)}`);
      return Object.hasOwn(obj, String(key)) ? obj[String(key)] : undefined;
    }
    return undefined;
  };

  const key = (k: string | Node, scope: Scope | undefined): Value => (typeof k === "string" ? k : ev(k, scope));

  const chain = (node: Node, scope: Scope | undefined): Value => {
    charge(1);
    if (node.t === "member") {
      const obj = chain(node.obj, scope);
      if (obj === SHORT) return SHORT;
      return read(obj, key(node.key, scope), node.optional);
    }
    if (node.t === "call") {
      const callee = node.callee;
      if (callee.t === "member") {
        const obj = chain(callee.obj, scope);
        if (obj === SHORT) return SHORT;
        if ((obj === undefined || obj === null) && callee.optional) return SHORT;
        const name = key(callee.key, scope);
        const args = spread(node.args, scope);
        if (obj instanceof Builtin) {
          const f = obj.members?.get(String(name));
          if (f === undefined && node.optional) return SHORT;
          return ctx.call(f ?? fail(`there is no ${String(name)}`), args);
        }
        if (obj === undefined || obj === null) return fail(`can't call .${String(name)} on ${kindOf(obj)}`);
        const table = METHODS.get(kindOf(obj));
        const method = typeof name === "string" && table && Object.hasOwn(table, name) ? table[name] : undefined;
        if (!method) {
          if (node.optional) return SHORT;
          return fail(`a ${kindOf(obj)} has no ${typeof name === "string" ? `.${name}()` : "such method"}`);
        }
        return method(obj, args, ctx);
      }
      const f = chain(callee, scope);
      if (f === SHORT) return SHORT;
      if ((f === undefined || f === null) && node.optional) return SHORT;
      return ctx.call(f, spread(node.args, scope));
    }
    return ev(node, scope);
  };

  const ev = (node: Node, scope: Scope | undefined): Value => {
    charge(1);
    switch (node.t) {
      case "lit":
        return node.v;
      case "ref":
        return lookup(node.ref);
      case "id":
        return lookupVar(node.name, scope);
      case "arr":
        return spread(node.items, scope);
      case "obj": {
        const out = {};
        for (const p of node.props) {
          if ("spread" in p) {
            const v = ev(p.spread, scope);
            if (v === undefined || v === null) continue;
            for (const [k, x] of Object.entries(objectOf(v))) (charge(1), setOwn(out, k, x));
          } else setOwn(out, p.key, ev(p.value, scope));
        }
        return out;
      }
      case "un": {
        const v = ev(node.arg, scope);
        if (node.op === "typeof") return typeName(v);
        if (node.op === "!") return !v;
        return finite(node.op === "-" ? -num(v) : num(v));
      }
      case "logic": {
        const l = ev(node.l, scope);
        if (node.op === "&&") return truthy(l) ? ev(node.r, scope) : l;
        if (node.op === "||") return truthy(l) ? l : ev(node.r, scope);
        return l === undefined || l === null ? ev(node.r, scope) : l;
      }
      case "cond":
        return truthy(ev(node.test, scope)) ? ev(node.a, scope) : ev(node.b, scope);
      case "bin":
        return binary(node.op, ev(node.l, scope), ev(node.r, scope));
      case "member":
      case "call": {
        const v = chain(node, scope);
        return v === SHORT ? undefined : v;
      }
      case "arrow":
        return new Closure(node.params, node.body, scope ?? { vars: new Map() });
    }
  };

  const binary = (op: string, a: Value, b: Value): Value => {
    switch (op) {
      case "+":
        if (typeof a === "number" && typeof b === "number") return finite(a + b);
        if (typeof a === "string" || typeof b === "string") return sized(piece(a) + piece(b));
        return fail(`can't add ${kindOf(a)} and ${kindOf(b)}`);
      case "-":
        return finite(num(a) - num(b));
      case "*":
        return finite(num(a) * num(b));
      case "/":
        return finite(num(a) / num(b));
      case "%":
        return finite(num(a) % num(b));
      case "**":
        return finite(num(a) ** num(b));
      case "==":
      case "===":
        return same(a, b, ctx);
      case "!=":
      case "!==":
        return !same(a, b, ctx);
      case "<":
        return cmp(a, b) < 0;
      case "<=":
        return cmp(a, b) <= 0;
      case ">":
        return cmp(a, b) > 0;
      default:
        return cmp(a, b) >= 0;
    }
  };

  /** What a formula made, as JSON: functions, NaN and holes in lists are errors. Frozen values came from the document. */
  const json = (v: Value, depth = 0): Json => {
    charge(1);
    if (depth > MAX_NEST) fail("that result is nested too deeply");
    if (v === null || typeof v === "string" || typeof v === "boolean") return v;
    if (typeof v === "number") return finite(v);
    if (v === undefined) return undefined;
    if (v instanceof Closure || v instanceof Builtin) return fail("a function is not a value");
    if (Object.isFrozen(v)) return v;
    if (Array.isArray(v)) {
      return v.map((x, i) => {
        const j = json(x, depth + 1);
        return j === undefined ? fail(`no value at [${i}] in a list: use ?? null`) : j;
      });
    }
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      const j = json(x, depth + 1);
      if (j !== undefined) setOwn(out, k, j);
    }
    return out;
  };

  try {
    return json(ev(ast, undefined));
  } catch (e) {
    if (e instanceof FormulaError) throw e;
    if (e instanceof RangeError && /call stack/i.test(e.message))
      throw new FormulaError("that formula is nested too deeply");
    throw new FormulaError(e instanceof Error ? e.message : String(e));
  }
}
