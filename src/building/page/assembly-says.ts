// What an assembly does, in words, for whoever approves it to weigh: what it adds, replaces and takes away, what its needs ask
// of each member, and what its SQL can reach.
import { describeSource } from "../../features/compute/page/source-says.ts";
import { uncommented } from "../../store/sqlite/sql.ts";
import { pagesIn } from "./code.ts";

/** What an assembly does to what is live, in words: each name it adds, replaces (and what the assembly it is
 * from says it does), takes away, and runs once. */
export function account(code: Record<string, string>, replaces: Record<string, string>) {
  const names = Object.keys(code);
  const once = names.filter((n) => n.endsWith(".sql") && code[n]);
  const kept = names.filter((n) => code[n] && !once.includes(n));
  // what the assembly says, quoted without the stop it ends with, as the sentence has its own
  const from = (n: string) => (replaces[n] ? `${n}, from “${replaces[n].replace(/[.!?]$/, "")}”` : n);
  return (
    [
      ["Adds", kept.filter((n) => !(n in replaces))],
      ["Replaces", kept.filter((n) => n in replaces).map(from)],
      ["Takes away", names.filter((n) => !code[n]).map(from)],
      ["Runs once:", once],
    ] as [string, string[]][]
  )
    .filter(([, them]) => them.length)
    .map(([does, them]) => `${does} ${them.join("; ")}.`)
    .concat(pagesIn(kept).map((at) => (at === "/" ? "" : `Its page is at ${at}.`)))
    .concat(needs(code), reaches(code))
    .filter(Boolean)
    .join(" ")
    .trim();
}

/** What its SQL reaches past what each member is shown, in words, for whoever approves it to weigh: every member's cells,
 * shared or not; what each has changed, in every doc; and what is kept sealed, a credential or a sign-in link, which SQL that runs in the store can open. */
function reaches(code: Record<string, string>) {
  const naming = (what: RegExp) =>
    Object.keys(code).filter((n) => n.endsWith(".sql") && what.test(uncommented(code[n]!)));
  return (
    [
      ["Its SQL can read every member's cells, shared or not", naming(/\b(catboat_cell|doc_cells)\b/i)],
      ["Its SQL can read what members changed, in every doc, and what it was before", naming(/\bcatboat_undo\b/i)],
      [
        "Its SQL can open members' credentials and sign-in links",
        naming(/\b(decrypt|catboat_compute_credential|catboat_link)\b/i),
      ],
    ] as [string, string[]][]
  )
    .filter(([, them]) => them.length)
    .map(([does, them]) => `${does}: ${them.join(", ")}.`);
}

/** What its needs files ask of each member's compute, in words: its sources, each with what it does (where it reaches,
 * and with which credential), its cells, and its credentials, each with where it goes and whether to post, those a member
 * may do without said so; or nothing. One that isn't JSON is said by its trial (`src/features/compute/needs/needs.ts`). */
function needs(code: Record<string, string>) {
  const named: Record<"sources" | "cells" | "credentials", string[]> = { sources: [], cells: [], credentials: [] };
  const say = (to: string[], name: string, need: unknown, does = "") => {
    const more = [does, (need as { optional?: unknown } | null)?.optional === true ? "optional" : ""].filter(Boolean);
    to.push(more.length ? `${name} (${more.join("; ")})` : name);
  };
  for (const [name, text] of Object.entries(code))
    if (name.endsWith(".needs.json") && text)
      try {
        const { cells = {}, credentials = {} } = JSON.parse(text) as Record<string, Record<string, unknown>>;
        for (const [cell, need] of Object.entries(cells))
          if (cell.startsWith("sources/"))
            say(
              named.sources,
              cell.slice("sources/".length),
              need,
              describeSource((need as { json?: unknown })?.json, "their"),
            );
          else say(named.cells, cell, need);
        for (const [credential, need] of Object.entries(credentials)) {
          const { host, posts } = need as { host?: string; posts?: boolean };
          say(named.credentials, credential, need, `for ${host}${posts ? ", to post with" : ""}`);
        }
      } catch {
        // its trial says why it can't be read
      }
  const said = Object.entries(named)
    .filter(([, them]) => them.length)
    .map(([what, them]) => `${what} ${them.join(", ")}`);
  return said.length ? `Needs of each member: ${said.join("; ")}.` : "";
}
