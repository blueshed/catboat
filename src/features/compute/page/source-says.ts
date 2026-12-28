// Says in words what a source does, from its entry. A person reads it wherever they decide on one: in Needs, as they set it
// up, and on an assembly, before it is approved.

type Entry = Record<string, unknown>;

/** For each kind of source, the parts its entry must have to be described, and how it is. */
const KINDS: Record<string, { parts: string[]; describe: (entry: Entry, whose: string) => string }> = {
  cron: { parts: ["into"], describe: (entry) => `sets the time ${schedule(entry)}` },
  bag: {
    parts: ["from", "keep", "into"],
    describe: ({ keep, from }) => `keeps the last ${keep as number} of ${cellName(from)}`,
  },
  fetch: {
    parts: ["url", "into"],
    describe: (entry, whose) => `fetches from ${host(entry)}${credential(entry, whose)}, ${schedule(entry)}`,
  },
  post: {
    parts: ["url", "from", "credential", "into"],
    describe: (entry, whose) =>
      `posts ${cellName(entry.from)} to ${host(entry)}${credential(entry, whose)}, each time it changes`,
  },
  doc: { parts: ["doc", "into"], describe: ({ doc }) => `reads the doc ${doc as string}` },
};

/** What the source with this entry does, and the cell it feeds; or "" where that is no source's entry. `whose` says whose
 * credential it goes with: "your", or "their". */
export function describeSource(entry: unknown, whose: string): string {
  const source = (entry ?? {}) as Entry;
  const kind = typeof source.kind === "string" && Object.hasOwn(KINDS, source.kind) ? KINDS[source.kind] : undefined;
  if (!kind || kind.parts.some((part) => source[part] == null)) return "";
  return `${kind.describe(source, whose)}, into ${cellName(source.into)}`;
}

/** A cell's name, from its path: `~/ask` is `ask`. */
const cellName = (path: unknown) => String(path).replace(/^~\//, "");
const host = ({ url }: Entry) => URL.parse(String(url))?.host;
const credential = ({ credential: name }: Entry, whose: string) =>
  name === undefined ? "" : ` with ${whose} credential ${name as string}`;
const schedule = ({ every, at }: Entry) =>
  every === undefined ? `at ${at as string}, in UTC` : `every ${duration(every as number)}`;

/** A time in the largest unit that says it whole. */
function duration(ms: number) {
  if (ms % 3_600_000 === 0) return `${ms / 3_600_000} h`;
  return ms % 60_000 === 0 ? `${ms / 60_000} min` : `${ms / 1000} s`;
}
