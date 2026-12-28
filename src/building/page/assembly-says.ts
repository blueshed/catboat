// What an assembly does, in words, for whoever approves it: the files it adds, replaces and takes away, what it needs of each
// member's compute, and what its SQL could read that members are never shown.
import { describeSource } from "../../features/compute/page/source-says.ts";
import { uncommented } from "../../store/sqlite/sql.ts";
import { pagesIn } from "./code.ts";

/** `code` is each of the assembly's files by its name, empty where it takes one away. `replaces` is, for each that is live
 * already, what the assembly it came from says it does. */
export function accountOf(code: Record<string, string>, replaces: Record<string, string>) {
  const names = Object.keys(code);
  const once = names.filter((name) => name.endsWith(".sql") && code[name]);
  const kept = names.filter((name) => code[name] && !once.includes(name));
  const taken = names.filter((name) => !code[name]);
  const withOrigin = (name: string) =>
    replaces[name] ? `${name}, from “${replaces[name].replace(/[.!?]$/, "")}”` : name;
  return [
    listing(
      "Adds",
      kept.filter((name) => !(name in replaces)),
    ),
    listing("Replaces", kept.filter((name) => name in replaces).map(withOrigin)),
    listing("Takes away", taken.map(withOrigin)),
    listing("Runs once:", once),
    ...pagesIn(kept)
      .filter((path) => path !== "/")
      .map((path) => `Its page is at ${path}.`),
    needsOf(code),
    ...whatSqlReaches(code),
  ]
    .filter(Boolean)
    .join(" ");
}

const listing = (does: string, names: string[]) => (names.length ? `${does} ${names.join("; ")}.` : "");

/** SQL runs in the store, past what each member is shown. These are the tables there that hold what is a member's own, or
 * secret, and the function that decrypts. */
const REACHES: [says: string, naming: RegExp][] = [
  ["Its SQL can read every member's cells, shared or not", /\b(catboat_cell|doc_cells)\b/i],
  ["Its SQL can read what members changed, in every doc, and what it was before", /\bcatboat_undo\b/i],
  ["Its SQL can open members' credentials and sign-in links", /\b(decrypt|catboat_compute_credential|catboat_link)\b/i],
];

function whatSqlReaches(code: Record<string, string>) {
  const sql = Object.entries(code).filter(([name]) => name.endsWith(".sql"));
  return REACHES.map(([says, naming]) => {
    const files = sql.filter(([, text]) => naming.test(uncommented(text))).map(([name]) => name);
    return files.length ? `${says}: ${files.join(", ")}.` : "";
  });
}

type Need = { optional?: unknown; json?: unknown; host?: string; posts?: boolean } | null;

/** What its needs files ask of each member: sources, with what each does, cells, and credentials, with where each goes. A file
 * that isn't JSON is passed over, as the trial says what is wrong with it. */
function needsOf(code: Record<string, string>) {
  const sources: string[] = [];
  const cells: string[] = [];
  const credentials: string[] = [];
  const describe = (name: string, need: Need, does = "") => {
    const more = [does, need?.optional === true ? "optional" : ""].filter(Boolean);
    return more.length ? `${name} (${more.join("; ")})` : name;
  };
  for (const [file, text] of Object.entries(code)) {
    if (!file.endsWith(".needs.json") || !text) continue;
    try {
      const needs = JSON.parse(text) as { cells?: Record<string, Need>; credentials?: Record<string, Need> };
      for (const [name, need] of Object.entries(needs.cells ?? {}))
        if (name.startsWith("sources/"))
          sources.push(describe(name.slice("sources/".length), need, describeSource(need?.json, "their")));
        else cells.push(describe(name, need));
      for (const [name, need] of Object.entries(needs.credentials ?? {}))
        credentials.push(describe(name, need, `for ${need!.host}${need!.posts ? ", to post with" : ""}`));
    } catch {
      // as above
    }
  }
  const lists = Object.entries({ sources, cells, credentials })
    .filter(([, names]) => names.length)
    .map(([what, names]) => `${what} ${names.join(", ")}`);
  return lists.length ? `Needs of each member: ${lists.join("; ")}.` : "";
}
