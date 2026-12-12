// Lists, as one assembly: its migration (with its words for an agent, the `skill` doc), its web components (its page
// among them, `home-page.js`) and styles, from lists' own files, made what a store keeps (a script is run with
// `lightsail` in reach, and imports nothing). `write(door)` writes it through an agent's link, as an agent would: an
// assembly, its writer's member's alone until approved.
import { page, skill } from "./as-code.ts";

const from = (path: string) => Bun.file(new URL(`../lists/${path}`, import.meta.url)).text();
const js = async (path: string) => {
  const code = new Bun.Transpiler({ loader: "ts" }).transformSync(await from(path));
  // what it imports from lightsail/thing and lightsail/said is in reach as `lightsail`; the blank page has the doc and a member's and
  // a link's rows, and each element is a web component of the assembly; anything else it imports isn't there, and
  // is said
  const other = code.match(
    /^import\b(?![^\n]*"(lightsail\/(thing|said|doc|a-member|a-link)|\.\/components\/[a-z-]+\.ts)")[^\n]*$/m,
  );
  if (other) throw new Error(`${path} imports what a web component kept in the store can't have: ${other[0]}`);
  return code
    .replace(/^import\s*\{([^}]*)\}\s*from\s*"lightsail\/(thing|said)";?$/gm, "const {$1} = lightsail;")
    .replace(/^import\b.*$/gm, "")
    .replace(/^export /gm, "")
    .trim();
};

/** Lists: what is kept, what is said and what a write means; what an agent is told; its look; and what it runs, its
 * page among it. */
export async function written() {
  const html = await from("index.html");
  // lists' words for an agent, whole: they quote names in backticks, each written `\``
  const words = (await from("server.ts"))
    .match(/export const words = `((?:\\.|[^`\\])*)`/)![1]!
    .replace(/\\(.)/g, "$1");
  // who's in is the blank page's own (`lightsail/the-members`): lists is lists, and items
  const kinds = ["a-list", "the-list", "an-item", "a-share"];
  const code: Record<string, string> = {
    "lists.sql": await from("lists.sql"),
    "skill.sql": skill([["lists", words]]),
    "lists.css": (await from("lists.css")).replace(/^@import.*$/m, "").trim(),
  };
  for (const kind of kinds) code[`${kind}.js`] = await js(`components/${kind}.ts`);
  // the page at `/`: what lists' page holds but its line of words and who's in, which the blank page has; and its
  // script, but for where a member or a link is made, which the blank page's avatar does
  code["home-page.js"] = page(
    "home-page",
    html
      .slice(html.indexOf("<nav>"), html.indexOf("<p id="))
      .replace(/\n\s*<lightsail-doc\s+id="members"[^>]*><\/lightsail-doc>/, "")
      .replace(/\n\s*<input id="new-(member|link)"[^\n]*/g, "")
      .trim(),
    (await js("page.ts")).replace(/^typed\("new-(member|link)".*\n?/gm, "").trim(),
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
