// What a source does, in words, from the entry that says it (`src/features/compute/sources/sources.ts`): what is reached, with whose credential,
// when, and the cell it feeds. Said wherever a person decides on one: in Needs (`the-needs`), as they set it up, and on
// an assembly (`an-assembly`), as it is approved.

/** A path as its cell is called: `~/ask` is `ask`. */
const cell = (path: unknown) => String(path).replace(/^~\//, "");
/** How often, in the largest unit that says it whole. */
const often = (ms: number) =>
  ms % 3_600_000 === 0 ? `${ms / 3_600_000} h` : ms % 60_000 === 0 ? `${ms / 60_000} min` : `${ms / 1000} s`;

/** What each kind of source is said by. */
const SAID_BY: Record<string, string[]> = {
  cron: ["into"],
  bag: ["from", "keep", "into"],
  fetch: ["url", "into"],
  post: ["url", "from", "credential", "into"],
  doc: ["doc", "into"],
};

/** What the entry does, `whose` credential it names ("your", or "their"); nothing for one no source is said by. */
export function sourceSays(entry: unknown, whose: string): string {
  const said = (entry ?? {}) as Record<string, unknown>;
  const { kind, url, every, at, from, into, keep, doc, credential } = said;
  if (typeof kind !== "string" || !Object.hasOwn(SAID_BY, kind) || SAID_BY[kind]!.some((part) => said[part] == null))
    return "";
  const when = every === undefined ? `at ${at as string}, in UTC` : `every ${often(every as number)}`;
  const host = URL.parse(String(url))?.host;
  const by = credential === undefined ? "" : ` with ${whose} credential ${credential as string}`;
  const does: Record<string, string> = {
    cron: `sets the time ${when}`,
    bag: `keeps the last ${keep as number} of ${cell(from)}`,
    fetch: `fetches from ${host}${by}, ${when}`,
    post: `posts ${cell(from)} to ${host}${by}, each time it changes`,
    doc: `reads the doc ${doc as string}`,
  };
  return `${does[kind]}, into ${cell(into)}`;
}
