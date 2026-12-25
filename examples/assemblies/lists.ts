// Lists, as one assembly: its migration, views and triggers (with its words for an agent, the `instructions` doc), its
// web components (its page among them, `home-page.js`) and styles, from lists' own files, made what a store keeps (a
// script is a module, run once what it imports from has run). `write(door)` writes it through an agent's link, as an
// agent would: an assembly, its writer's member's alone until approved.
import { exampleCss, instructions, module, page, parted, propose } from "./as-code.ts";

const from = (path: string) => Bun.file(new URL(`../lists/${path}`, import.meta.url)).text();
/** A script of lists', as an assembly holds it: its imports kept, from catboat and from each other. */
const js = async (path: string) => module(await from(path));

/** Lists: what is kept, what is said and what a write means; what an agent is told; its look; and what it runs, its
 * page among it. */
export async function written() {
  const html = await from("index.html");
  const [tables, sql] = parted(await from("lists.migration.sql"));
  // who's in is the blank page's own (`catboat/the-members`): lists is lists, and items
  const kinds = ["a-list", "the-list", "an-item", "a-share"];
  const code: Record<string, string> = {
    "lists.migration.sql": tables,
    "lists.sql": sql,
    "instructions.sql": instructions([["lists", (await from("lists.md")).trim()]]),
    // what the patterns share too, in its own file as theirs is, so a store keeps it once
    "columns.css": await from("../columns.css"),
    "lists.css": await exampleCss((await from("lists.css")).replace(/^@import "\.\.\/columns\.css";\n/m, "")),
  };
  for (const kind of kinds) code[`${kind}.js`] = await js(`components/${kind}.ts`);
  // the page at `/`: what lists' page holds under its head, which the blank page has its own of (undo and who's in), so
  // its title goes to the head of its column
  code["home-page.js"] = page(
    "home-page",
    html
      .slice(html.indexOf("<nav"), html.indexOf("<p id="))
      .replace(/<nav[^>]*>/, "$&\n      <h1>Lists</h1>")
      .trim(),
    await js("page.ts"),
  );
  return {
    says: "Lists, shared by their maker: what is kept, what an agent is told, the page, how it looks, and what it runs.",
    code,
  };
}

/** Write it through a door (`http://…/mcp/<link>`), in one call; answers what the door said. */
export const write = async (door: string) => propose(door, await written());
