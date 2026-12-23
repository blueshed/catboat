// Japan, as one assembly for `blank`: its migration (tables and seeded Kyoto & Osaka decks), views, triggers
// and agent instructions, its web components (including `home-page.js` and `deck-page.js`), and styles.
import { apart, callTool, exampleCss, module, page } from "./as-code.ts";

const from = (path: string) => Bun.file(new URL(`../japan/${path}`, import.meta.url)).text();
const js = async (path: string) => module(await from(path));
const body = (html: string, start: string) => html.slice(html.indexOf(start), html.indexOf(`<p id="no"`)).trim();

/** Japan card decks, timeline and map as one assembly. */
export async function written() {
  const [tables, sql] = await Promise.all([from("japan.tables.sql"), from("japan.sql")]);
  const { sql: own, instructions } = apart(sql, "japan", await from("japan.md"));
  const code: Record<string, string> = {
    "japan.migration.sql": [tables, (await from("data.sql")).replace(/^insert into /gm, "insert or ignore into ")].join(
      "\n",
    ),
    "japan.sql": own,
    "instructions.sql": instructions,
    "home-page.js": page("home-page", body(await from("index.html"), "<nav>"), await js("page.ts")),
    "deck-page.js": page("deck-page", body(await from("deck.html"), "<main>"), await js("deck.ts")),
    "week-and-month.js": await js("../week-and-month.ts"),
    "japan.css": await exampleCss(await from("japan.css")),
    "pocket.css": `:root:has(deck-page) {\n  body { --page: 56rem; }\n  #shell-members { display: none; }\n}`,
  };
  for (const file of await Array.fromAsync(
    new Bun.Glob("*.ts").scan(new URL("../japan/components/", import.meta.url).pathname),
  ))
    code[file.replace(/\.ts$/, ".js")] = await js(`components/${file}`);
  return {
    says: "Japan: live travel card decks with Deck, Timeline and Map views, QR pocket links, seeded Kyoto and Osaka decks, and agent instructions.",
    code,
  };
}

/** Write it through a door (`http://…/mcp/<link>`), in one call; answers what the door said. */
export async function write(door: string) {
  return callTool(door, "add_thing", { doc: "assemblies", kind: "an-assembly", fields: await written() });
}
