// Japan as one assembly: its decks for Kyoto and Osaka, a page of routes at `/`, and a deck's own page at `/deck`.
import { drawn, page } from "../../examples/assemblies/as-code.ts";
import { propose } from "../../examples/assemblies/door.ts";
import { packed } from "./packed.ts";

const { text, js, css, rows, sql, components } = packed("japan");

export async function written() {
  const { tables, sql: own, instructions } = await sql();
  const code: Record<string, string> = {
    "japan.migration.sql": [tables, await rows()].join("\n"),
    "japan.sql": own,
    "instructions.sql": instructions,
    "home-page.js": page("home-page", drawn(await text("index.html")), await js("page.ts")),
    "deck-page.js": page("deck-page", drawn(await text("deck.html")), await js("deck.ts")),
    "week-and-month.js": await js("../week-and-month.ts"),
    "dragging.js": await js("../dragging.ts"),
    "days.js": await js("../days.ts"),
    ...(await css()),
    "pocket.css": `:root:has(deck-page) {\n  body { --page: 56rem; }\n  #shell-members { display: none; }\n}`,
    ...(await components()),
  };
  return {
    says: "Japan: live travel card decks with Deck, Timeline and Map views, QR pocket links, seeded Kyoto and Osaka decks, and agent instructions.",
    code,
    places: Object.keys(code).filter((name) => name.endsWith(".css")),
  };
}

export const write = async (door: string) => propose(door, await written());
