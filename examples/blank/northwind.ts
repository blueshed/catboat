// Northwind, as one change: from Northwind's own files, a page of routes and a customer's page beside it, what is
// kept and what a write means, its rows, its look and its scripts, and its words for an agent. Its scripts keep
// their imports (from lightsail, and from each other, as `./fields.js`): a view's script is a module, run once what
// it imports from has run. `write(door)` writes it through an agent's link, as an agent would.

const from = (path: string) => Bun.file(new URL(`../northwind/${path}`, import.meta.url)).text();

/** A script of Northwind's, as a view holds it: its types gone, and what it imports of its own named as a view. */
const js = async (path: string) =>
  new Bun.Transpiler({ loader: "ts" })
    .transformSync(await from(path))
    .replace(/(["'])\.\/(?:components\/)?([a-z-]+)\.ts\1/g, `"./$2.js"`)
    .trim();

/** A page's own html: what its body holds, but its line of words and script, which the blank page has. */
const body = (html: string) => html.slice(html.indexOf("<nav>"), html.indexOf(`<p id="no"`)).trim();

/** Northwind: its rows first (a step, with the tables they go in), then all the rest. Written again, a fix to a
 *  look or a script, the step finds its tables and rows there, and leaves them as they are. */
export async function written() {
  const sql = await from("northwind.sql");
  // its tables, made by the step its rows are put in by, and found made by the SQL after it
  const tables = sql.match(/^create (?:table|index) if not exists [\s\S]*?;$/gm)!.join("\n");
  const code: Record<string, string> = {
    "northwind.step.sql": [
      tables,
      (await from("data.sql")).replace(/^insert into /gm, "insert or ignore into "),
      // the first member is whoever is at the top of the tree: the VP
      `update member set name = (select first || ' ' || last from employee where reports_to is null)
        where id = 1 and name = 'Root';`,
    ].join("\n"),
    // its document ends with the views, or they go from the page
    "northwind.sql": sql.replace(
      "from members m left join staff s on s.member = m.id and m.kind = 'a-member';",
      "from members m left join staff s on s.member = m.id and m.kind = 'a-member'\nunion all select * from views;",
    ),
    "northwind.md": await from("northwind.md"),
    "page.html": body(await from("index.html")),
    "customer.html": body(await from("customer.html")),
    "northwind.css": (await from("northwind.css")).replace(/^@import.*$/m, "").trim(),
    // a customer's page is narrower, and has no corner of who's in: they aren't one of us
    "customer.css": `body[data-route="customer"] { --page: 46rem; }\n#shell-members { display: none; }`,
    "route.js": await js("route.ts"),
    "page.js": await js("page.ts"),
    "customer.js": await js("customer.ts"),
  };
  for (const file of await Array.fromAsync(
    new Bun.Glob("*.ts").scan(new URL("../northwind/components/", import.meta.url).pathname),
  ))
    code[file.replace(/\.ts$/, ".js")] = await js(`components/${file}`);
  return {
    says: "Northwind: a trading company's orders, customers, products and suppliers, each a route, and who sees which; a customer's own page; its rows.",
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
      params: { name: "add_thing", arguments: { doc: "drafts", kind: "a-draft", body: await written() } },
    }),
  });
  return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
}
