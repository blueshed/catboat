// Lists, as views: its page, stylesheet, script and elements, from lists' own files, made what a store
// keeps (a `.js` view is run with `lightsail` in reach, and imports nothing). `write(door)` writes them
// through an agent's link, as an agent would: each a draft, its writer's member's alone until approved.
const from = (path: string) => Bun.file(new URL(`../lists/${path}`, import.meta.url)).text();
const js = async (path: string) =>
  new Bun.Transpiler({ loader: "ts" })
    .transformSync(await from(path))
    .replace(/^import\s*\{([^}]*)\}\s*from\s*"lightsail\/thing";?$/gm, "const {$1} = lightsail;")
    .replace(/^import\b.*$/gm, "")
    .replace(/^export /gm, "")
    .trim();

/** The views, what a page is made of first and what it runs last. */
export async function written() {
  const html = await from("index.html");
  const kinds = ["a-list", "the-list", "an-item", "a-share", "a-member"];
  return [
    {
      name: "page.html",
      says: "The page: my lists and who's in beside the list that is open.",
      // the page's line of words is the blank page's own
      code: html.slice(html.indexOf("<nav>"), html.indexOf("<p id="))?.trim(),
    },
    {
      name: "lists.css",
      says: "How lists' own things look.",
      code: (await from("lists.css")).replace(/^@import.*$/m, "").trim(),
    },
    ...(await Promise.all(
      kinds.map(async (kind) => ({
        name: `${kind}.js`,
        says: `How ${kind} is drawn, and what it asks.`,
        code: await js(`components/${kind}.ts`),
      })),
    )),
    { name: "page.js", says: "Which list is open, and where to type.", code: await js("page.ts") },
  ];
}

/** Write them through a door (`http://…/mcp/<link>`), one after another; answers what each write was told. */
export async function write(door: string) {
  const told: string[] = [];
  for (const [id, body] of (await written()).entries()) {
    const res = await fetch(door, {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name: "add_thing", arguments: { doc: "views", kind: "a-view", body } },
      }),
    });
    const { result } = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
    told.push(`${body.name}: ${result.isError ? result.content[0]!.text : "written"}`);
  }
  return told;
}
