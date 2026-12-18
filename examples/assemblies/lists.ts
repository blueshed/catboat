// Lists, as one assembly: its migration, views and triggers (with its words for an agent, the `instructions` doc), its
// web components (its page among them, `home-page.js`) and styles, from lists' own files, made what a store keeps (a
// script is a module, run once what it imports from has run). `write(door)` writes it through an agent's link, as an
// agent would: an assembly, its writer's member's alone until approved.
import { instructions, module, page } from "./as-code.ts";

const from = (path: string) => Bun.file(new URL(`../lists/${path}`, import.meta.url)).text();
/** A script of lists', as an assembly holds it: its imports kept, from catboat and from each other. */
const js = async (path: string) => module(await from(path));

/** Lists: what is kept, what is said and what a write means; what an agent is told; its look; and what it runs, its
 * page among it. */
export async function written() {
  const html = await from("index.html");
  // lists' words for an agent, whole: they quote names in backticks, each written `\``
  const words = (await from("server.ts"))
    .match(/export const words = `((?:\\.|[^`\\])*)`/)![1]!
    .replace(/\\(.)/g, "$1");
  // who's in is the blank page's own (`catboat/the-members`): lists is lists, and items
  const kinds = ["a-list", "the-list", "an-item", "a-share"];
  const code: Record<string, string> = {
    "lists.migration.sql": await from("lists.tables.sql"),
    "lists.sql": await from("lists.sql"),
    "instructions.sql": instructions([["lists", words]]),
    "lists.css": (await from("lists.css")).replace(/^@import.*$/m, "").trim(),
  };
  for (const kind of kinds) code[`${kind}.js`] = await js(`components/${kind}.ts`);
  // the page at `/`: what lists' page holds but its line of words and who's in, which the blank page has; and its
  // script, but for where a member or a link is made, which the blank page's avatar does
  code["home-page.js"] = page(
    "home-page",
    html
      .slice(html.indexOf("<nav>"), html.indexOf("<p id="))
      .replace(/\n\s*<catboat-doc\s+id="members"[^>]*><\/catboat-doc>/, "")
      .replace(/\n\s*<form>\s*<input\s+id="new-(?:member|link)"[\s\S]*?<\/form>/g, "")
      .trim(),
    (await js("page.ts")).replace(/^adds\("new-(member|link)".*\n?/gm, "").trim(),
  );
  return {
    says: "Lists, shared by their maker: what is kept, what an agent is told, the page, how it looks, and what it runs.",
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
