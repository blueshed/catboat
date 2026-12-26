// An app in code (`examples/lists/`), as an assembly holds it: each script a module without its types, and each page a
// web component.

/** The name an assembly gives a script of the app's (`components/a-list.ts`): `a-list.js`, as it has no folders. */
export const moduleName = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.ts$/, ".js");

/** A script as an assembly holds it: its types gone, and what it imports of the app's own (`./components/a-list.ts`, or
 * `../../week-and-month.ts`, which another example shares) by the name it has there (`./a-list.js`). */
export const module = (ts: string) =>
  new Bun.Transpiler({ loader: "ts" })
    .transformSync(ts)
    .replace(/(["'])(\.{1,2}\/[^"'\n]+\.ts)\1/g, (_, _quote, path: string) => `"./${moduleName(path)}"`)
    .trim();

/** What a page holds that its web component draws: its `nav` and its `main`, whole. Blank's page has its own head and
 * header (undo, and who's in). `column` is html put at the head of the nav. */
export const drawn = (html: string, column = "") =>
  new HTMLRewriter()
    .onDocument({ doctype: (doctype) => void doctype.remove() })
    .on("html, body", { element: (el) => void el.removeAndKeepContent() })
    .on("head, body > :not(nav):not(main)", { element: (el) => void el.remove() })
    .on("nav", { element: (el) => void el.prepend(column, { html: true }) })
    .transform(html)
    .trim();

/** Leading ES module import statements (including multi-line named/default/namespace imports) to hoist above `page()`. */
const IMPORT = /^[ \t]*import(?:\s+[\s\S]*?\s+from\s*|\s*)["'][^"']+["'];?[ \t]*(?:\/\/[^\n]*)?$/gm;

/** A page's web component: the html it holds, drawn inside itself (which carries `display: contents`, so the page's
 * stylesheet lays it out as it does any catboat page's), and then its script, run once it is drawn. What the script
 * imports stays at the top, as in any module. */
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
