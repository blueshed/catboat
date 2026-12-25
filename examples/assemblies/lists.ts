// Lists, as one assembly: the app in code (`examples/lists/`), as an app that is grown holds it. It is where Tasks goes
// (`tasks/`), and shows that an app in code can go into Blank. An app that starts there needs none of this: its assembly
// is the files themselves, as `board/` is.
import { drawn, module, page, parted } from "./as-code.ts";
import { stylesheets } from "./carry.ts";
import { live, propose } from "./door.ts";
import { mergeInstructions } from "./instructions.ts";

const at = (path: string) => new URL(`../lists/${path}`, import.meta.url).pathname;
const text = (path: string) => Bun.file(at(path)).text();

/** The assembly, for an app where `now` is live: its words for an agent go beside those told already, and a stylesheet it
 * shares is left as it is there. */
export async function lists(now: Record<string, string> = {}) {
  const [migration, sql] = parted(await text("lists.migration.sql"));
  const sheets = await stylesheets(at("lists.css"), now);
  const code: Record<string, string> = {
    "lists.migration.sql": migration,
    "lists.sql": sql,
    "instructions.sql": mergeInstructions(now["instructions.sql"] ?? "", "lists", (await text("lists.md")).trim()),
    ...sheets,
  };
  for (const file of [...new Bun.Glob("*.ts").scanSync(at("components"))].sort())
    code[file.replace(/\.ts$/, ".js")] = module(await text(`components/${file}`));
  // Blank's page has a header of its own, so Lists' title goes at the head of its column. An assembly that adds to this page
  // imports `listsPage`, so its trial fails where the app's page is another's
  code["home-page.js"] = `${page(
    "home-page",
    drawn(await text("index.html"), "\n      <h1>Lists</h1>"),
    module(await text("page.ts")),
  )}
/** Lists' page, where it is the one that is open. */
export const listsPage = () => document.querySelector("home-page");`;
  return {
    says: "Lists to make, share with whoever is in, and tick off together.",
    code,
    places: Object.keys(sheets),
  };
}

/** Write it through a door (`http://…/mcp/<link>`). Answers what the door said. An app that has a page at `/` keeps it: this
 * is refused there. */
export async function write(door: string) {
  const now = await live(door);
  if (now["home-page.js"])
    throw new Error("there is a page at / already, and Lists would replace it: write Lists into a Blank without one");
  return propose(door, await lists(now));
}
