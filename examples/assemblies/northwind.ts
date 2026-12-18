// Northwind, as one assembly: from Northwind's own files, its migration (tables and seeded rows), views and triggers
// (with what an agent is told, its `instructions` doc), its web components (a page of routes, `home-page.js`, and a
// customer's page beside it, `customer-page.js`) and styles. Its scripts keep their imports (from catboat, and from
// each other, as `./fields.js`): a web component's script is a module, run once what it imports from has run.
// `write(door)` writes it through an agent's link, as an agent would.
import { module, page } from "./as-code.ts";

const from = (path: string) => Bun.file(new URL(`../northwind/${path}`, import.meta.url)).text();

/** A script of Northwind's, as an assembly holds it. */
const js = async (path: string) => module(await from(path));

/** What a page holds: what its body holds, but its line of words and script, which the blank page has. */
const body = (html: string) => html.slice(html.indexOf("<nav>"), html.indexOf(`<p id="no"`)).trim();

/** Northwind: its tables and rows first (a migration), then all the rest. Written again, a fix to a
 *  look or a script, the migration finds its tables and rows there, and leaves them as they are. */
export async function written() {
  const [tables, sql] = await Promise.all([from("northwind.tables.sql"), from("northwind.sql")]);
  const code: Record<string, string> = {
    "northwind.migration.sql": [
      tables,
      (await from("data.sql")).replace(/^insert into /gm, "insert or ignore into "),
      // the first member is whoever is at the top of the tree: the VP
      `update member set name = (select first || ' ' || last from employee where reports_to is null)
        where id = 1 and name = 'Root';`,
    ].join("\n"),
    // its words for everyone are its instructions doc's too, after those of whom an agent works for
    "northwind.sql": sql.replace(
      "from us u where u.top;",
      `from us u where u.top
union all
select a.who, 'instructions', 'a-word', 4, json_object('text', '${(await from("northwind.md")).trim().replaceAll("'", "''")}')
from asks a;`,
    ),
    "home-page.js": page("home-page", body(await from("index.html")), await js("page.ts")),
    "customer-page.js": page("customer-page", body(await from("customer.html")), await js("customer.ts")),
    "northwind.css": (await from("northwind.css")).replace(/^@import.*$/m, "").trim(),
    // a customer's page is narrower, and has no corner of who's in: they aren't one of us
    "customer.css": `:root:has(customer-page) {\n  body { --page: 46rem; }\n  #shell-members { display: none; }\n}`,
    "route.js": await js("route.ts"),
  };
  for (const file of await Array.fromAsync(
    new Bun.Glob("*.ts").scan(new URL("../northwind/components/", import.meta.url).pathname),
  ))
    code[file.replace(/\.ts$/, ".js")] = await js(`components/${file}`);
  return {
    says: "Northwind: a trading company's orders, customers, products and suppliers, each a route, and who sees which; a customer's own page; its rows; and what an agent is told.",
    code,
  };
}

/** Write it through a door (`http://…/mcp/<link>`), in one call; answers what the door said. */
export async function write(door: string) {
  const res = await fetch(door, {
    method: "POST",
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "add_thing", arguments: { doc: "assemblies", kind: "an-assembly", fields: await written() } },
    }),
  });
  return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
}
