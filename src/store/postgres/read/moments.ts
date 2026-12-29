// Which writes a reading saw, by PostgreSQL's own number of each transaction. Another server's write is heard of only after it is
// kept (`NOTIFY`), and a doc may be read in between. So this says whether everything new in a reading has been heard of.
// The numbers are given out to every database of the same PostgreSQL in one order, so a write in another counts as one that wasn't.

/** How many writes that were heard of to remember, and how many may lie between two moments before they count as unknown. */
const REMEMBER = 1024;

/** SQL for the moment that a transaction reads the store at: `xmin:xmax:` and those between, with commas, that aren't over. */
export const MOMENT = "txid_current_snapshot()::text";

/** Every write under `from` is over, none from `to` on is, and of those between all but `open` are. */
function parse(moment: string) {
  const [from = "", to = "", open = ""] = moment.split(":");
  return { from: BigInt(from), to: BigInt(to), open: open.split(",").filter(Boolean).map(BigInt) };
}

export type Moments = ReturnType<typeof createMoments>;

export function createMoments() {
  const heardOf = new Set<string>();
  let lastAsked: string | undefined;
  return {
    /** Everyone watching has been told of this write. */
    heard(xid: string) {
      heardOf.add(xid);
      if (heardOf.size > REMEMBER) heardOf.delete(heardOf.values().next().value!);
    },
    /** The open docs were asked again, as they were at this moment. */
    asked: (moment: string) => void (lastAsked = moment),
    /** The moment the open docs were just asked at. It is said once, as a doc may be read otherwise the next time. */
    takeAsked() {
      const moment = lastAsked;
      lastAsked = undefined;
      return moment;
    },
    /** Whether every write that is over by `after`, and wasn't by `before`, has been heard of. */
    isAllHeard(before: string, after: string): boolean {
      const [then, now] = [parse(before), parse(after)];
      if (now.to - then.to > REMEMBER) return false;
      const since = [...then.open];
      for (let xid = then.to; xid < now.to; xid++) since.push(xid);
      return since.every((xid) => now.open.includes(xid) || heardOf.has(String(xid)));
    },
  };
}
