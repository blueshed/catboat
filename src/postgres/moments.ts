// Whether anything that a doc reads has been written since it was last read, so that a write needn't read it again to answer what it
// changed. PostgreSQL numbers each transaction that writes, and says which were over at a moment (`pg_current_snapshot`).
import { type At, type DocViewPart, isSteady } from "../core/store.ts";

/** Which moment a transaction sees. `own` is its own number, where it has written: what it sees is then what everybody does once it is
 * kept, unless more is written as it is. */
export type PgMoment = { seen: string; own?: string | null };

/** The SQL that asks for the moment, as the last of several statements, and what those answered. */
export const SEEN = "select pg_current_snapshot()::text as seen";
export const seenIn = (answers: unknown): PgMoment => (answers as PgMoment[][]).flat().at(-1)!;

/** The most transactions between two moments that are looked at, and the most writes of this server's that are remembered. */
const MOST = 1000;

/** A moment as numbers: the first transaction that hadn't begun, and those before it that weren't over. */
function numbersIn({ seen }: PgMoment) {
  const [, end, open] = seen.split(":");
  return { end: Number(end), open: open ? open.split(",").map(Number) : [] };
}

export type Moments = ReturnType<typeof createMoments>;

export function createMoments() {
  /** The tables that each of this server's own writes changed, by its number. */
  const changed = new Map<number, string[]>();

  return {
    /** Note a write of this server's that is kept, and all that it changed. */
    wrote(own: string, tables: string[]) {
      changed.set(Number(own), tables);
      if (changed.size > MOST) changed.delete(changed.keys().next().value!);
    },
    /** Whether these parts of a view say what they said at another moment. So they do where each transaction that is over since is that
     * reading's own, or a write of this server's to other tables. One of another database, or that wrote nothing here, isn't known for
     * that, so this may answer no where nothing changed, and never yes where something did. */
    isStill(parts: DocViewPart[], at: At, now: PgMoment): boolean {
      if (!at || !isSteady(parts)) return false;
      const [then, today] = [numbersIn(at as PgMoment), numbersIn(now)];
      if (today.end - then.end > MOST) return false;
      const isElsewhere = (id: number) =>
        id === Number((at as PgMoment).own) ||
        !(changed.get(id)?.some((table) => parts.some(({ reads }) => reads!.has(table))) ?? true);
      const since = Array.from({ length: today.end - then.end }, (_, i) => then.end + i);
      return [...then.open, ...since].every((id) => today.open.includes(id) || isElsewhere(id));
    },
  };
}
