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
