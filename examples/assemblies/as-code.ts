// What the blank page's assemblies hold, as code: a page is a web component (`home-page.js` is the page at `/`,
// `customer-page.js` the page at `/customer`), drawing its html and running its script once it has; and what
// an agent is told of the app is the `instructions` doc, each assembly's words a thing of it, written so that
// another assembly can read it back and put its own beside it, as tasks does beside lists.

import { past } from "../../src/sql.ts";

/** Leading ES module import statements (including multi-line named/default/namespace imports) to hoist above `page()`. */
const IMPORT = /^[ \t]*import(?:\s+[\s\S]*?\s+from\s*|\s*)["'][^"']+["'];?[ \t]*(?:\/\/[^\n]*)?$/gm;

/** A script as an assembly keeps it: its types gone, and what it imports of its own (`./components/a-list.ts`, or
 * `../../week-and-month.ts`, which another example shares) named as it is kept (`./a-list.js`). */
export const module = (ts: string) =>
  new Bun.Transpiler({ loader: "ts" })
    .transformSync(ts)
    .replace(/(["'])\.{1,2}\/(?:(?:\.\.|components)\/)*([a-z-]+)\.ts\1/g, `"./$2.js"`)
    .trim();

/** A page's web component: the html it holds, drawn inside itself (which carries `display: contents`, so the page's
 * stylesheet lays it out as it does any catboat page's), and then its script, run once it is drawn. What the script
 * imports stays at the top, as a web component's imports are. */
export function page(tag: string, html: string, js = "") {
  // an import is hoisted whole, though it is said over many lines (a word after it, as `// needed`, is left out)
  const imports = (js.match(IMPORT) ?? []).map((i) => i.replace(/[ \t]*\/\/[^\n]*$/, ""));
  const body = js
    .replace(IMPORT, "")
    .trim()
    .replace(/^(?=.)/gm, "    ");
  const text = html.replace(/[\\`]|\$\{/g, "\\$&");
  return [
    `import { define as _define } from "catboat/thing";`,
    ...imports,
    `const HTML = \`${text}\`;`,
    `_define("${tag}", class extends HTMLElement {`,
    `  connectedCallback() {`,
    `    this.setAttribute("data-catboat-page", "");`,
    `    if (this.firstChild) return;`,
    `    this.innerHTML = HTML;`,
    ...(body ? [body] : []),
    `  }`,
    `});`,
  ].join("\n");
}

const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;

/** Strip only leading and trailing whitespace/comments using a forward quote-aware scan (`past()`) so internal
 * comments (e.g. `from asks /* staff *\/ where who = 1 /* end *\/`) never swallow intervening SQL (review 057, 058). */
function trimSql(sql: string): string {
  let first = -1;
  let last = 0;
  for (let i = 0; i < sql.length;) {
    const ch = sql[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if ((ch === "-" && sql[i + 1] === "-") || (ch === "/" && sql[i + 1] === "*")) {
      i = past(sql, i);
      continue;
    }
    if (first === -1) first = i;
    const next = past(sql, i);
    i = next > i ? next : i + 1;
    last = i;
  }
  return first === -1 ? "" : sql.slice(first, last);
}

const GENERATED =
  /^select\s+(?:([a-z_]\w*)\.)?who\s*,\s*'instructions'\s*,\s*'a-word'\s*,\s*'((?:[^']|'')*)'\s*,\s*(?:json_object|jsonb_build_object)\s*\(\s*'text'\s*,\s*'(?:[^']|'')*'\s*\)\s+from\s+asks(?:\s+(?:as\s+)?([a-z_]\w*))?$/i;
const SELECT_END = new Set(["from", "where", "union", "except", "intersect", "order", "limit", "group", "having"]);

/** Extract a static string-literal 4th (`key`) column from a `SELECT` branch, handling comments, parenthesized
 * expressions with commas (`coalesce(a.who, 0)`), `distinct`/`all`, aliases (`as key`, `as 'key'`, `key`, `[key]`),
 * parenthesized literals (`('chat')`), `collate`, `cast('chat' as text)`, and SQLite double-quoted literals (`"chat"`).
 * Returns `null` for computed keys such as `'chat' || '-private'` (review 060, finding 2). */
function staticInstructionKey(core: string): string | null {
  const m = /^select\b/i.exec(core);
  if (!m) throw new Error("instructions.sql contains an unsupported branch — merge it by hand");
  type ColTok = { kind: "str" | "qstr" | "id" | "sym"; value: string };
  const cols: ColTok[][] = [[]];
  let depth = 0;
  let i = m[0].length;
  const skipTrivia = () => {
    while (i < core.length) {
      if (/\s/.test(core[i]!)) {
        i++;
        continue;
      }
      if ((core[i] === "-" && core[i + 1] === "-") || (core[i] === "/" && core[i + 1] === "*")) {
        i = past(core, i);
        continue;
      }
      break;
    }
  };
  skipTrivia();
  const mod = /^(?:distinct|all)\b/i.exec(core.slice(i));
  if (mod) i += mod[0].length;
  for (; i < core.length;) {
    skipTrivia();
    if (i >= core.length) break;
    const ch = core[i]!;
    const end = past(core, i);
    if (end > i) {
      cols[cols.length - 1]!.push(
        ch === "'"
          ? { kind: "str", value: core.slice(i + 1, end - 1).replaceAll("''", "'") }
          : ch === '"'
            ? { kind: "qstr", value: core.slice(i + 1, end - 1).replaceAll('""', '"') }
            : { kind: "id", value: core.slice(i, end) },
      );
      i = end;
      continue;
    }
    if (ch === "(") {
      depth++;
      cols[cols.length - 1]!.push({ kind: "sym", value: "(" });
      i++;
      continue;
    }
    if (ch === ")") {
      depth--;
      cols[cols.length - 1]!.push({ kind: "sym", value: ")" });
      i++;
      continue;
    }
    if (depth === 0 && ch === ",") {
      cols.push([]);
      i++;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const w = /^[A-Za-z_][A-Za-z0-9_]*/.exec(core.slice(i))![0];
      if (depth === 0 && SELECT_END.has(w.toLowerCase())) break;
      cols[cols.length - 1]!.push({ kind: "id", value: w.toLowerCase() });
      i += w.length;
      continue;
    }
    cols[cols.length - 1]!.push({ kind: "sym", value: ch });
    i++;
  }
  const col = cols[3];
  if (!col?.length) return null;
  const isAlias = (t: ColTok) => t.kind === "id" || t.kind === "str" || t.kind === "qstr";
  const unwrap = (tokens: ColTok[]): ColTok[] => {
    let e = tokens.slice();
    // strip trailing `as <alias>` or bare trailing `<alias>` (not `collate <name>`)
    if (e.length >= 3 && e[e.length - 2]!.kind === "id" && e[e.length - 2]!.value === "as" && isAlias(e[e.length - 1]!))
      e = e.slice(0, -2);
    else if (
      e.length >= 2 &&
      isAlias(e[e.length - 1]!) &&
      e[e.length - 2]!.value !== "collate" &&
      (e[e.length - 2]!.kind === "str" || e[e.length - 2]!.kind === "qstr" || e[e.length - 2]!.value === ")")
    )
      e = e.slice(0, -1);
    // strip trailing `collate <name>`
    if (e.length >= 3 && e[e.length - 2]!.kind === "id" && e[e.length - 2]!.value === "collate") e = e.slice(0, -2);
    // unwrap matching outer parentheses `((...))`
    while (e.length >= 3 && e[0]!.value === "(" && e[e.length - 1]!.value === ")") {
      let d = 0;
      let wrapsAll = true;
      for (let k = 0; k < e.length - 1; k++) {
        if (e[k]!.value === "(") d++;
        else if (e[k]!.value === ")") d--;
        if (d === 0) {
          wrapsAll = false;
          break;
        }
      }
      if (!wrapsAll) break;
      e = e.slice(1, -1);
    }
    // unwrap `cast(<expr> as text)`
    if (
      e.length >= 6 &&
      e[0]!.kind === "id" &&
      e[0]!.value === "cast" &&
      e[1]!.value === "(" &&
      e[e.length - 1]!.value === ")" &&
      e[e.length - 3]!.kind === "id" &&
      e[e.length - 3]!.value === "as" &&
      e[e.length - 2]!.kind === "id" &&
      e[e.length - 2]!.value === "text"
    )
      return unwrap(e.slice(2, -3));
    return e.length < tokens.length ? unwrap(e) : e;
  };
  const expr = unwrap(col);
  return expr.length === 1 && (expr[0]!.kind === "str" || expr[0]!.kind === "qstr") ? expr[0]!.value : null;
}

/** Split the body of `create view doc_instructions (...) as ...;` into its top-level `union all` SELECT branches,
 * preserving every `from`, `join`, and `where` clause verbatim so restricted instructions are never widened to
 * everyone (todo 290, review 057, review 060). Throws if non-empty SQL is not a supported `doc_instructions` view. */
function instructionBranches(sql: string): { generated: boolean; key: string | null; branch: string }[] {
  const trimmed = trimSql(sql);
  if (!trimmed) return [];
  const noSemi = trimmed.endsWith(";") ? trimSql(trimmed.slice(0, -1)) : trimmed;
  const head = /^create\s+view\s+doc_instructions\s*\([^)]*\)\s+as\s+([\s\S]+)$/i.exec(noSemi);
  if (!head)
    throw new Error(
      "instructions.sql is not a single `create view doc_instructions (...) as ...` statement — merge it by hand so restricted branches stay intact",
    );
  const body = head[1]!.trim();
  const branches: string[] = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < body.length;) {
    const next = past(body, i);
    if (next > i) {
      i = next;
      continue;
    }
    const ch = body[i]!;
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (depth === 0 && ch === ";")
      throw new Error(
        "instructions.sql contains multiple statements — merge it by hand so restricted branches stay intact",
      );
    else if (depth === 0) {
      const u = /^\bunion\s+all\b/i.exec(body.slice(i));
      if (u && (i === 0 || /\s/.test(body[i - 1]!))) {
        branches.push(body.slice(start, i).trim());
        i += u[0].length;
        start = i;
        continue;
      }
    }
    i++;
  }
  branches.push(body.slice(start).trim());
  return branches.map((branch) => {
    const core = trimSql(branch);
    const g = GENERATED.exec(core);
    if (g && (!g[1] || g[1] === g[3])) return { generated: true, key: g[2]!.replaceAll("''", "'"), branch };
    return { generated: false, key: staticInstructionKey(core), branch };
  });
}

/** Merge a single `(name, text)` instruction branch into an existing `instructions.sql`, replacing only an unconditional
 * generated branch for `name` and refusing to overwrite custom/restricted branches with the same key (todo 290,
 * review 057). `object` is what makes a thing's fields in the store's SQL: PostgreSQL's is `jsonb_build_object`. */
export function mergeInstructions(existingSql: string, name: string, text: string, object = "json_object") {
  const kept: string[] = [];
  for (const b of instructionBranches(existingSql)) {
    if (b.key === name) {
      if (!b.generated)
        throw new Error(
          `instructions.sql has a custom or restricted branch for ${name} — merge it by hand so its audience stays intact`,
        );
      continue;
    }
    kept.push(b.branch);
  }
  const added = `select a.who, 'instructions', 'a-word', ${quote(name)}, ${object}('text', ${quote(text)}) from asks a`;
  return [
    "-- instructions: what an agent at the door is told of the app, after the door's own words: each assembly's, in order",
    "create view doc_instructions (who, doc, kind, key, fields) as",
    [...kept, added].join("\nunion all\n") + ";",
  ].join("\n");
}

/** An example's SQL, and apart from it the view of what an agent is told, with `md`, the app's words for everyone, after
 * those of whom it works for: in a file of their own, where another assembly's words are put beside them. */
export function apart(sql: string, name: string, md: string) {
  const from = sql.indexOf("create view doc_instructions");
  let to = from;
  // to its end, past what is quoted or a comment
  while (sql[to] !== ";") to = Math.max(past(sql, to), to + 1);
  return {
    sql: sql.slice(0, from) + sql.slice(to + 1),
    instructions: mergeInstructions(sql.slice(from, to + 1), name, md.trim()),
  };
}

/** The `instructions` doc, as SQL says it: each name's words, in order, to whoever asks. */
export function instructions(words: [string, string][]) {
  return [
    "-- instructions: what an agent at the door is told of the app, after the door's own words: each assembly's, in order",
    "create view doc_instructions (who, doc, kind, key, fields) as",
    words
      .map(
        ([name, text]) =>
          `select a.who, 'instructions', 'a-word', ${quote(name)}, json_object('text', ${quote(text)}) from asks a`,
      )
      .join("\nunion all\n") + ";",
  ].join("\n");
}

/** The words an `instructions` doc of `instructions()`'s says, by name, in order, on either store. */
export const words = (sql = ""): [string, string][] =>
  [...sql.matchAll(/'a-word', '([^']*)', (?:json|jsonb_build)_object\('text', '((?:[^']|'')*)'\)/g)].map((m) => [
    m[1]!,
    m[2]!.replaceAll("''", "'"),
  ]);

/** An example's stylesheet with those it shares (`@import "../examples.css";`) said in it, each without its own import
 * (`catboat/page.css`, which Blank already loads). */
export async function exampleCss(raw: string) {
  let css = raw;
  for (const [line, name] of raw.matchAll(/^@import\s+"\.\.\/([\w-]+\.css)";$/gm)) {
    const shared = await Bun.file(new URL(`../${name}`, import.meta.url)).text();
    css = css.replace(line, () => shared.replace(/^@import.*$/m, "").trim());
  }
  return css.trim();
}

/** What a door answers a link that opens nothing with (`src/mcp.ts`). */
const NO_LINK = -32001;

/** Call one MCP tool on a door (`http://…/mcp/<link>`): what it answers, a refusal (`isError`) among them. */
export async function call(door: string, name: string, args: object) {
  const res = await fetch(door, {
    method: "POST",
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  // a page's address, given for an agent's link, answers with the page
  const said: unknown = res.headers.get("content-type")?.startsWith("application/json") ? await res.json() : {};
  const { result, error } = said as {
    result?: { isError?: boolean; content: { text: string }[] };
    error?: { code: number; message: string };
  };
  if (result) return result;
  if (error && error.code !== NO_LINK) throw new Error(error.message);
  throw new Error("that link opens nothing here: copy your agent's link again, from its page");
}

/** Call one, and return its first text block; refused, its words are thrown (review 058, finding 5). */
export async function callTool(door: string, name: string, args: object) {
  const { isError, content } = await call(door, name, args);
  if (isError) throw new Error(content[0]!.text);
  return content[0]!.text;
}
