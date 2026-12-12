// An app's SQL as it said lightsail's words before todo 91, said in the spec's: a thing's `id` its `key`, its `body`
// its `fields`, and the view joining every doc's `docs`, not `document`. The step that brings an assembly's code
// forward (`assemblies.ts`) asks it; what is the app's own (a table's `id`, words in a string, a comment) is left as
// it is. It reads SQL as tokens, so a word is renamed only where it is lightsail's:
// - each doc's view's columns, `doc_<name> (who, doc, kind, id, body)`;
// - `new.id`, `old.body` in a trigger on a doc's view;
// - `'id'` and `'body'` among the keys of a `json_object` that says `'kind'`: a thing held;
// - `id` and `body` read from a doc's view (`doc_…`, `document`, `members`), by its alias, or bare where it is the
//   only table its select reads;
// - `document`, the view, wherever it is named;
// - in a string, an op written for an agent as JSON (`{"kind": …, "id": 2, "body": {…}}`), on a line saying `"kind"`.
// SQL from before it isn't renamed again: a word renamed is never one it renames.

type Tok = { k: "s" | "c" | "q" | "w" | "p" | "_"; v: string };

const lex = (sql: string): Tok[] =>
  [
    ...sql.matchAll(
      /('(?:[^']|'')*'?)|(--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:[^"]|"")*"?|\[[^\]]*\]?|`[^`]*`?)|([A-Za-z_][A-Za-z0-9_$]*)|(\s+)|([\s\S])/g,
    ),
  ].map((m) => ({
    k: m[1] != null ? "s" : m[2] != null ? "c" : m[3] != null ? "q" : m[4] != null ? "w" : m[5] != null ? "_" : "p",
    v: m[0],
  }));

const RENAMED: Record<string, string> = { id: "key", body: "fields" };
/** A view whose rows are things: `(who, doc, kind, id, body)`. */
const docLike = (name: string) => /^(doc_\w+|document|members)$/i.test(name);
const CLAUSE = new Set(["where", "group", "order", "limit", "having", "window", "union", "intersect", "except"]);
const NOT_ALIAS = new Set([
  ...CLAUSE,
  "join",
  "left",
  "right",
  "inner",
  "outer",
  "cross",
  "natural",
  "on",
  "using",
  "set",
]);

/** A JSON op an agent is shown, on one line of words: its `id` its `key`, its `body` its `fields`. */
const ops = (words: string) =>
  words
    .split("\n")
    .map((line) =>
      line.includes('"kind":') ? line.replace(/"id":/g, '"key":').replace(/"body":/g, '"fields":') : line,
    )
    .join("\n");

/** Words for an agent (an assembly's `.md`), as `renamed` says them in a string. */
export const renamedWords = ops;

export function renamed(sql: string): string {
  const toks = lex(sql);
  // the tokens that say something, by their place among all
  const S = toks.flatMap((t, i) => (t.k === "c" || t.k === "_" ? [] : [i]));
  const v = (j: number) => toks[S[j]!]?.v ?? "";
  const w = (j: number) => (toks[S[j]!]?.k === "w" ? v(j).toLowerCase() : "");
  const rename = (j: number) => {
    const to = RENAMED[w(j)];
    if (to) toks[S[j]!]!.v = to;
  };

  // each statement: a trigger's runs to its own `end`, past the `;` of each it holds (a `case` has an `end` too)
  const statements: [number, number][] = [];
  for (let i = 0; i < S.length;) {
    const trigger = w(i) === "create" && (w(i + 1) === "trigger" || (/^temp/.test(w(i + 1)) && w(i + 2) === "trigger"));
    let j = i;
    let body = false;
    let cases = 0;
    for (; j < S.length; j++) {
      if (!trigger) {
        if (v(j) === ";") break;
      } else if (w(j) === "begin") body = true;
      else if (body && w(j) === "case") cases++;
      else if (body && w(j) === "end" && cases) cases--;
      else if (body && w(j) === "end") {
        while (j < S.length && v(j) !== ";") j++;
        break;
      }
    }
    statements.push([i, Math.min(j, S.length - 1)]);
    i = j + 1;
  }

  for (const [from, to] of statements) {
    // a view of things: its columns
    if (w(from) === "create" && w(from + 1) === "view") {
      let n = from + 2;
      if (w(n) === "if") n += 3;
      if (docLike(v(n)) && v(n + 1) === "(") for (let j = n + 2; j <= to && v(j) !== ")"; j++) rename(j);
    }
    // a trigger on a doc's view: its new and old row
    if (w(from) === "create" && /trigger/.test(w(from + 1) + w(from + 2))) {
      let on = from;
      while (on < to && w(on) !== "on") on++;
      if (docLike(v(on + 1)))
        for (let j = on; j <= to; j++) if ((w(j) === "new" || w(j) === "old") && v(j + 1) === ".") rename(j + 2);
    }

    // which scope each token is in: a select's own, a `(select …)` within, a statement within a trigger, a union's
    // branch. A function's or a list's brackets are no scope of their own
    const scope: number[] = [];
    const depth: number[] = [];
    const stack: { id: number; select: boolean }[] = [];
    // the scope each is within: a select's, the one it is written in; a union's branch, its first branch's
    const parent = new Map<number, number>();
    let next = 0;
    let root = next++;
    // a view's own columns, before its `as`, are no select's
    let head = w(from) === "create" && w(from + 1) === "view";
    for (let j = from; j <= to; j++) {
      const open = stack.findLast((s) => s.select);
      depth[j] = stack.length;
      if (v(j) === "(") {
        const select = ["select", "with", "values"].includes(w(j + 1));
        if (select) parent.set(next, open?.id ?? root);
        stack.push({ id: select ? next++ : -1, select });
        scope[j] = select ? stack.at(-1)!.id : (open?.id ?? root);
        continue;
      }
      if (v(j) === ")") {
        scope[j] = open?.id ?? root;
        stack.pop();
        continue;
      }
      if (["union", "intersect", "except", "begin"].includes(w(j)) || v(j) === ";") {
        if (open) (parent.set(next, parent.get(open.id)!), (open.id = next++));
        else root = next++;
      }
      if (head && w(j) === "as" && !stack.length) {
        head = false;
        root = next++;
      }
      scope[j] = head ? -1 : (open?.id ?? root);
    }

    // a doc's view read: by its alias anywhere within, bare where its select reads nothing else
    for (let j = from; j < to; j++) {
      if (!["from", "join", "update", "into"].includes(w(j)) || !docLike(v(j + 1))) continue;
      const at = scope[j]!;
      let n = j + 2;
      if (w(n) === "as") n++;
      const alias = toks[S[n]!]?.k === "w" && !NOT_ALIAS.has(w(n)) ? w(n) : null;
      let alone = w(j) !== "join";
      for (let k = j + 1; k <= to && alone; k++) {
        if (scope[k] !== at || depth[k] !== depth[j]) continue;
        if (CLAUSE.has(w(k))) break;
        if (v(k) === "," || w(k) === "join") alone = false;
      }
      for (let k = from; k <= to; k++)
        if (scope[k] !== -1 && RENAMED[w(k)]) {
          const qualified = v(k - 1) === ".";
          if (qualified && alias && w(k - 2) === alias && within(parent, scope[k]!, at)) rename(k);
          else if (!qualified && alone && scope[k] === at && v(k + 1) !== "(" && w(k - 1) !== "as") rename(k);
        }
    }

    // a thing held: the keys of a json_object that says 'kind'
    for (let j = from; j < to; j++) {
      if (w(j) !== "json_object" || v(j + 1) !== "(") continue;
      const keys: number[] = [];
      let depth = 0;
      let arg = 0;
      for (let k = j + 2; k <= to; k++) {
        if (v(k) === "(") depth++;
        else if (v(k) === ")" && depth-- === 0) break;
        else if (v(k) === "," && depth === 0) arg++;
        else if (depth === 0 && arg % 2 === 0 && toks[S[k]!]!.k === "s") keys.push(k);
      }
      if (keys.some((k) => v(k) === "'kind'"))
        for (const k of keys)
          if (v(k) === "'id'" || v(k) === "'body'") toks[S[k]!]!.v = v(k) === "'id'" ? "'key'" : "'fields'";
    }
  }

  for (const t of toks) {
    if (t.k === "w" && t.v.toLowerCase() === "document") t.v = "docs";
    if (t.k === "s") t.v = ops(t.v);
  }
  return toks.map((t) => t.v).join("");
}

/** Whether a scope is `at`, or one within it. */
function within(parent: Map<number, number>, scope: number | undefined, at: number) {
  for (; scope !== undefined; scope = parent.get(scope)) if (scope === at) return true;
  return false;
}
