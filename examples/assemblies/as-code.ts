// What the blank page's assemblies hold, as code: a page is a web component (`home-page.js` is the page at `/`,
// `customer-page.js` the page at `/customer`), drawing its html and running its script once it has; and what
// an agent is told of the app is the `instructions` doc, each assembly's words a thing of it, written so that
// another assembly can read it back and put its own beside it, as tasks does beside lists.

import { columns, past, statements, type Token, tokens } from "../../src/sql.ts";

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

/** SQL without the comments and spaces around it: those inside it stay. */
function bare(sql: string) {
  const said = [...tokens(sql)];
  return sql.slice(said[0]?.from ?? 0, said.at(-1)?.to ?? 0);
}

/** Words said to whoever asks, as `mergeInstructions` writes them. */
const TO_EVERYONE =
  /^select\s+(?:[a-z_]\w*\.)?who\s*,\s*'instructions'\s*,\s*'a-word'\s*,\s*'(?:[^']|'')*'\s*,\s*(?:json_object|jsonb_build_object)\s*\(\s*'text'\s*,\s*'(?:[^']|'')*'\s*\)\s+from\s+asks(?:\s+(?:as\s+)?[a-z_]\w*)?$/i;

/** Whether a branch says `name` as its thing's key: its fourth column, however that is written (`('chat')`,
 * `cast('chat' as text)`, `"chat" as key`), but where the name is only part of a longer one (`'chat' || '-private'`). */
const says = (branch: string, name: string) =>
  [...columns(branch, 3)].some(
    (key) => key.some((t) => t.kind !== "word" && t.value === name) && !key.some((t) => t.value === "|"),
  );

/** The `select`s an `instructions` view joins by `union all`, each word for word, its `where` with it: what is said to
 * some is never said to everyone. SQL that is anything but that view is refused. */
function branches(sql: string) {
  const byHand = "merge it by hand so restricted branches stay intact";
  const [view, another] = statements(sql);
  if (!view) return [];
  if (another) throw new Error(`instructions.sql contains multiple statements — ${byHand}`);
  const body = /^create\s+view\s+doc_instructions\s*\([^)]*\)\s+as\s+([\s\S]+?);?$/i.exec(bare(view.text))?.[1];
  if (!body)
    throw new Error(
      `instructions.sql is not a single \`create view doc_instructions (...) as ...\` statement — ${byHand}`,
    );
  const found: string[] = [];
  let depth = 0;
  let from = 0;
  let before: Token | undefined;
  for (const t of tokens(body)) {
    if (t.kind === "mark") depth += t.value === "(" ? 1 : t.value === ")" ? -1 : 0;
    if (depth === 0 && t.kind === "word" && t.value === "all" && before?.kind === "word" && before.value === "union") {
      found.push(body.slice(from, before.from).trim());
      from = t.to;
    }
    before = t;
  }
  found.push(body.slice(from).trim());
  if (found.some((branch) => !/^select\b/i.test(bare(branch))))
    throw new Error("instructions.sql contains an unsupported branch — merge it by hand");
  return found;
}

/** An `instructions.sql` with `text` said as `name`, in place of what it said to everyone as that name, and after the
 * rest. Where it says that name in a way of its own (to some, say) it is refused: who reads it would change. `object`
 * is what makes a thing's fields in the store's SQL: PostgreSQL's is `jsonb_build_object`. */
export function mergeInstructions(existing: string, name: string, text: string, object = "json_object") {
  const kept = branches(existing).filter((branch) => {
    if (!says(branch, name)) return true;
    if (TO_EVERYONE.test(bare(branch))) return false;
    throw new Error(
      `instructions.sql has a custom or restricted branch for ${name} — merge it by hand so its audience stays intact`,
    );
  });
  const added = `select a.who, 'instructions', 'a-word', ${quote(name)}, ${object}('text', ${quote(text)}) from asks a`;
  return [
    "-- instructions: what an agent at the door is told of the app, after the door's own words: each assembly's, in order",
    "create view doc_instructions (who, doc, kind, key, fields) as",
    [...kept, added].join("\nunion all\n") + ";",
  ].join("\n");
}

/** The `instructions` doc, as SQL says it: each name's words, in order, to whoever asks. */
export const instructions = (words: [string, string][]) =>
  words.reduce((sql, [name, text]) => mergeInstructions(sql, name, text), "");

/** An app's SQL as an assembly keeps it: its tables, a migration, run each time one that holds it is approved, so it leaves
 * those that are there; and what comes from its first view on, run at every start. */
export function parted(sql: string): [string, string] {
  const at = sql.search(/^(?:--.*\n)*create view /m);
  return [sql.slice(0, at).replace(/^create (table|index) /gm, "create $1 if not exists "), sql.slice(at)];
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

/** The words an `instructions.sql` of `mergeInstructions` says, by name, in order, on either store. */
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

/** Call one, and answer its first words; refused, those are thrown. */
export async function callTool(door: string, name: string, args: object) {
  const { isError, content } = await call(door, name, args);
  if (isError) throw new Error(content[0]!.text);
  return content[0]!.text;
}

/** What is everyone's in a door's store, by name. */
export async function live(door: string): Promise<Record<string, string>> {
  const things = JSON.parse(await callTool(door, "read_doc", { doc: "code" })) as {
    key: string;
    fields: { code?: string };
  }[];
  return Object.fromEntries(
    things.flatMap(({ key, fields }) => (fields.code === undefined ? [] : [[key, fields.code]])),
  );
}

/** An assembly, as it is written: what it does, its code by name, and where its names stand, unless by name. */
export type Assembly = { says: string; code: Record<string, string>; places?: string[] | undefined };

/** Write an assembly through a door, for a person to try and approve. Answers what the door said. */
export const propose = (door: string, fields: Assembly) =>
  callTool(door, "add_thing", { doc: "assemblies", kind: "an-assembly", fields });
