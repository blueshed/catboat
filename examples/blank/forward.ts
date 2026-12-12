// A blank page written before is brought forward by one assembly, from the code that is everyone's now, as an agent
// reads it. Written before each doc's query was a view of its own (`doc_…`), its lists' and tasks' SQL made
// `document` themselves, which lightsail now makes of every `doc_` view: lists' SQL is lists' as it is now. Written
// while the library took a page's html (`page.html`) and an agent's words (`lists.md`) as code, it holds them still
// (`a-leftover`): a page's html and its script are made its web component (`home-page.js` at `/`,
// `customer-page.js` at `/customer`), its own look said under it, and the words the `skill` doc; and what they
// were is taken away. Tasks, where they are, are tasks as they are written now (`tasks.ts`), which put their own
// places beside lists' page. Nothing else of the page is touched, so what was written
// into it since (its look, its aisles) stays as it was. `write(door)` writes it through an agent's link, as an
// agent would; a person approves it.
import lists from "../lists/lists.sql" with { type: "text" };
import { page, skill, words } from "./as-code.ts";
import { apart, tasks } from "./tasks.ts";

/** A page's own look, said where it is: under its web component, wherever that is placed. What it said of the page
 * itself (`:root`) is said of the page that holds it (`&`): nested, `:root` would be a page within the page. */
export const own = (tag: string, css: string) => `:root:has(${tag}) {\n${css.replace(/:root\b/g, "&")}\n}`;

/** The assembly, from the code that is everyone's now (by name): or why there is nothing to bring forward. */
export function forward(now: Record<string, string | undefined>) {
  const code: Record<string, string> = {};
  const old = now["lists.sql"]?.includes("create view docs");
  if (old) code["lists.sql"] = lists;
  // a page's html, and its script, its web component; `page.html` is the page at `/`
  for (const name of Object.keys(now).filter((n) => n.endsWith(".html"))) {
    const stem = name.slice(0, -".html".length);
    const tag = stem === "page" ? "home-page" : `${stem}-page`;
    // what tasks put in lists' page is tasks' own script's to put there now
    code[`${tag}.js`] = page(tag, apart(now[name]!), now[`${stem}.js`]);
    code[name] = "";
    if (now[`${stem}.js`] != null) code[`${stem}.js`] = "";
    // its own look was drawn there alone: now everywhere, so it says where it is
    if (now[`${stem}.css`] != null) code[`${stem}.css`] = own(tag, now[`${stem}.css`]!);
  }
  // an agent's words, the skill doc's
  const md = Object.keys(now).filter((n) => n.endsWith(".md"));
  if (md.length) {
    const says = Object.entries(now).find(
      ([n, c]) => n !== "skill.sql" && n.endsWith(".sql") && c?.includes("doc_skill"),
    );
    if (says) throw new Error(`${says[0]} says the skill doc already: write what ${md.join(", ")} say there`);
    code["skill.sql"] = skill([
      ...words(now["skill.sql"]),
      ...md.map((n) => [n.slice(0, -".md".length), now[n]!] as [string, string]),
    ]);
    for (const n of md) code[n] = "";
  }
  if (!Object.keys(code).length) throw new Error("there is nothing to bring forward: it is as the library has it now");
  // tasks, as they are written now, beside lists' page as it is now
  if (old || now["tasks.sql"])
    Object.assign(code, tasks(code["skill.sql"] ?? now["skill.sql"] ?? "", now["tasks.sql"]).code);
  return {
    says: "The page as the library has it now: each doc a view of its own, the page a web component, and what an agent is told the skill doc; nothing else of the page changed.",
    code,
  };
}

/** Write it through a door (`http://…/mcp/<link>`), in one call, from what the door reads; answers what it said. */
export async function write(door: string) {
  const call = async (name: string, args: object) => {
    const res = await fetch(door, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  };
  const code = JSON.parse(await call("read_doc", { doc: "code" })) as { key: string; fields: { code?: string } }[];
  const now = Object.fromEntries(code.map((v) => [v.key, v.fields.code]));
  return call("add_thing", { doc: "assemblies", kind: "an-assembly", fields: forward(now) });
}
