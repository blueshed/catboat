// What the blank page's assemblies hold, as code: a page is a web component (`home-page.js` is the page at `/`,
// `customer-page.js` the page at `/customer`), drawing its html and running its script once it has; and what
// an agent is told of the app is the `instructions` doc, each assembly's words a thing of it, written so that
// another assembly can read it back and put its own beside it, as tasks does beside lists.

/** Leading ES module import statements (including multi-line named/default/namespace imports) to hoist above `page()`. */
const IMPORT = /^[ \t]*import(?:\s+[\s\S]*?\s+from\s*|\s*)["'][^"']+["'];?[ \t]*(?:\/\/[^\n]*)?$/gm;

/** A script as an assembly keeps it: its types gone, and what it imports of its own (`./components/a-list.ts`)
 * named as it is kept (`./a-list.js`). What it imports is read as the page reads it (`catboat/script`). */
export const module = (ts: string) =>
  new Bun.Transpiler({ loader: "ts" })
    .transformSync(ts)
    .replace(/(["'])\.\/(?:components\/)?([a-z-]+)\.ts\1/g, `"./$2.js"`)
    .trim();

/** A page's web component: the html it holds, drawn before it as the body's own (where the page's stylesheet lays it
 * out, as it does any catboat page's), and then its script, run once it is drawn. What the script imports stays at
 * the top, as a web component's imports are. */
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
    `    if (this.drawn) return;`,
    `    this.drawn = true;`,
    `    this.insertAdjacentHTML("beforebegin", HTML);`,
    ...(body ? [body] : []),
    `  }`,
    `});`,
  ].join("\n");
}

const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;

/** Advance past one SQL string, quoted identifier, or comment at `i`, returning the index after it (or -1 if none). */
function skipToken(sql: string, i: number): number {
  const ch = sql[i]!;
  if (ch === "'" || ch === '"') {
    for (let j = i + 1; j < sql.length; j++) {
      if (sql[j] === ch) {
        if (sql[j + 1] === ch) j++;
        else return j + 1;
      }
    }
    throw new Error("instructions.sql has an unclosed quote — merge it by hand");
  }
  if (ch === "-" && sql[i + 1] === "-") {
    const nl = sql.indexOf("\n", i + 2);
    return nl === -1 ? sql.length : nl + 1;
  }
  if (ch === "/" && sql[i + 1] === "*") {
    const end = sql.indexOf("*/", i + 2);
    if (end === -1) throw new Error("instructions.sql has an unclosed comment — merge it by hand");
    return end + 2;
  }
  return -1;
}

/** Strip only leading and trailing whitespace/comments using a forward quote-aware scan so internal comments
 * (e.g. `from asks /* staff *\/ where who = 1 /* end *\/`) never swallow intervening SQL (review 057, finding 1). */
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
      i = skipToken(sql, i);
      continue;
    }
    if (first === -1) first = i;
    const next = skipToken(sql, i);
    i = next === -1 ? i + 1 : next;
    last = i;
  }
  return first === -1 ? "" : sql.slice(first, last);
}

const GENERATED =
  /^select\s+(?:([a-z_]\w*)\.)?who\s*,\s*'instructions'\s*,\s*'a-word'\s*,\s*'((?:[^']|'')*)'\s*,\s*json_object\s*\(\s*'text'\s*,\s*'(?:[^']|'')*'\s*\)\s+from\s+asks(?:\s+(?:as\s+)?([a-z_]\w*))?$/i;
const LITERAL_KEY = /^select\s+[^,]+,\s*'instructions'\s*,\s*'a-word'\s*,\s*'((?:[^']|'')*)'\s*,/i;

/** Split the body of `create view doc_instructions (...) as ...;` into its top-level `union all` SELECT branches,
 * preserving every `from`, `join`, and `where` clause verbatim so restricted instructions are never widened to
 * everyone (todo 290, review 057). Throws if non-empty SQL is not a supported `doc_instructions` view. */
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
    const skipped = skipToken(body, i);
    if (skipped !== -1) {
      i = skipped;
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
    if (!/^select\b/i.test(core)) throw new Error("instructions.sql contains an unsupported branch — merge it by hand");
    const g = GENERATED.exec(core);
    if (g && (!g[1] || g[1] === g[3])) return { generated: true, key: g[2]!.replaceAll("''", "'"), branch };
    const m = LITERAL_KEY.exec(core);
    return { generated: false, key: m ? m[1]!.replaceAll("''", "'") : null, branch };
  });
}

/** Merge a single `(name, text)` instruction branch into an existing `instructions.sql`, replacing only an unconditional
 * generated branch for `name` and refusing to overwrite custom/restricted branches with the same key (todo 290,
 * review 057). */
export function mergeInstructions(existingSql: string, name: string, text: string) {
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
  const added = `select a.who, 'instructions', 'a-word', ${quote(name)}, json_object('text', ${quote(text)}) from asks a`;
  return [
    "-- instructions: what an agent at the door is told of the app, after the door's own words: each assembly's, in order",
    "create view doc_instructions (who, doc, kind, key, fields) as",
    [...kept, added].join("\nunion all\n") + ";",
  ].join("\n");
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

/** The words an `instructions` doc of `instructions()`'s says, by name, in order. */
export const words = (sql = ""): [string, string][] =>
  [...sql.matchAll(/'a-word', '([^']*)', json_object\('text', '((?:[^']|'')*)'\)/g)].map((m) => [
    m[1]!,
    m[2]!.replaceAll("''", "'"),
  ]);
