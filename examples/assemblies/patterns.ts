// The patterns, each grown in blank as an assembly of its own, from its folder beside this (`chat/`, `inbox/`…): chat,
// an inbox, a poll, a leaderboard, bookings, reminders and search (tests/bench/patterns.ts measures their SQL), and a
// dungeon, a game on a board that an agent is the master of. Each is a page at its own path (`/chat`…), so any of them,
// or all, stand in one blank; each adds its words to what an agent is told (`instructions.sql`), beside those already there, as tasks does beside lists.
// All but the dungeon share one look, `columns.css`, which goes in with each.
import { mergeInstructions } from "./as-code.ts";
import { read } from "./carry.ts";

export const PATTERNS = ["chat", "inbox", "poll", "board", "bookings", "reminders", "search", "dungeon"] as const;
export type Pattern = (typeof PATTERNS)[number];

/** What each says, for the person who approves it. */
const SAYS: Record<Pattern, string> = {
  chat: "Chat at /chat: rooms anyone may join, each with its last 50 messages, said to whoever is in it.",
  inbox: "An inbox each at /inbox: letters sent to someone by name, and how many are unread.",
  poll: "Polls at /poll: a question and its choices, each with its count of votes; a vote each, changed at will.",
  board: "A leaderboard at /board: the top 50 by points, in their places, and my own place wherever it is.",
  bookings:
    "Bookings at /bookings: spaces anyone may book, from one time to another, each booking saying if it clashes.",
  reminders: "Reminders at /reminders: each their own, the soonest first, marked once due (the page's clock).",
  search: "Search at /search: notes everyone keeps, found by the words each person asks (SQLite's full-text index).",
  dungeon:
    "A dungeon at /dungeon: each person a hero who sees as far as their light, on a board of squares holding what stands on them; an agent its master.",
};

const folder = (name: Pattern) => new URL(name, import.meta.url).pathname;

/** The pattern's assembly, beside what an agent is told now (`said`, the `instructions.sql` that is everyone's). */
export async function assembly(name: Pattern, said = "") {
  const md = (await Bun.file(`${folder(name)}/${name}.md`).text()).trim();
  const css = new URL("../columns.css", import.meta.url);
  const look = name === "dungeon" ? {} : { "columns.css": await Bun.file(css).text() };
  return {
    says: SAYS[name],
    code: { ...look, ...(await read(folder(name))), "instructions.sql": mergeInstructions(said, name, md) },
  };
}

/** Write a pattern in, as an agent would, through the door of an agent's link. Answers what the door says. */
export async function write(door: string, name: string) {
  if (!(PATTERNS as readonly string[]).includes(name)) throw new Error(`say one of ${PATTERNS.join(", ")}`);
  const call = async (tool: string, args: object) => {
    const res = await fetch(door, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }),
    });
    return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  };
  const code = JSON.parse(await call("read_doc", { doc: "code" })) as { key: string; fields: { code?: string } }[];
  const said = code.find((c) => c.key === "instructions.sql")?.fields.code;
  return call("add_thing", { doc: "assemblies", kind: "an-assembly", fields: await assembly(name as Pattern, said) });
}
