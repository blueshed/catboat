// The record of the files kept (`catboat_file`), by whom and when, and of those a sweep has copied (`catboat_sweeping`): its
// rules, said once for both databases, and what they ask of each (`FileStore`).
import type { Catboat } from "../../runtime/loop.ts";
import { type InWrite, of, type Step } from "../../store/in-write.ts";
import type { Who } from "../../store/store.ts";

/** Whose a pass is, and the copy of the app it reads through, if it is a copy's. */
type Bearer = { who: Who; copy?: Catboat };

/** What files ask of a database in its own way. */
export type FileStore = {
  /** Do some work in a write of its own; or ask something, and write nothing. */
  write: <T>(work: (t: InWrite) => Step<T>) => Promise<T>;
  read: <T>(work: (t: InWrite) => Step<T>) => Promise<T>;
  /** SQL for the `name` of each file some doc holds, as anyone sees it. */
  held: string;
  /** Sweep, where no other server is sweeping. */
  alone: (sweep: () => Promise<void>) => Promise<void>;
  /** Whose a pass to a file is, while it is good. */
  bearer: (pass: string) => Promise<Bearer | undefined>;
};

/** A record of files, as `recordIn` answers it. */
export type FileRecord = ReturnType<typeof recordIn>;

/** The record, in a store. A file is needed while a doc holds it, or one has since `before`. */
export function recordIn({ write, read, held }: FileStore) {
  /** The names of the files some doc holds. It reads every doc, so it is asked for only where it is needed. */
  function* heldIn(t: InWrite): Step<string[]> {
    return (yield* of(t.rows<{ name: string }>(held))).map((f) => f.name);
  }
  function* needed(t: InWrite, name: string, before: number): Step<boolean> {
    const lately = `select unheld is null or unheld > $2 as lately from catboat_file where name = $1`;
    const [file] = yield* of(t.rows<{ lately: number | boolean }>(lately, name, before));
    return !!file && (!!file.lately || (yield* heldIn(t)).includes(name));
  }
  /** Claim a file, where all they have kept, but for these files, leaves room for it. */
  function* claiming(t: InWrite, name: string, who: Who, size: number, unheld: number, but: string[]) {
    const at = Date.now();
    if ((yield* of(t.rows(`select 1 from catboat_file where name = $1`, name))).length) {
      // kept again while no doc holds it, it is unheld from now
      yield* of(t.rows(`update catboat_file set unheld = $2 where name = $1 and unheld is not null`, name, at));
      return { at, fresh: false };
    }
    const its = t.asWho(who);
    const kept = `select coalesce(sum(size), 0) as n from catboat_file where who in ($1, $2) and name not in ${t.names(3)}`;
    const [sum] = yield* of(t.rows<{ n: number | string }>(kept, ...its, JSON.stringify(but)));
    if (Number(sum!.n) + size > unheld) return undefined;
    const add = `insert into catboat_file (name, who, size, at, unheld) values ($1, $2, $3, $4, $4)`;
    yield* of(t.rows(add, name, its[0], size, at));
    return { at, fresh: true };
  }
  return {
    /** Say a file is kept, before its bytes are, so that all someone keeps at once counts towards what they may keep that no
     * doc holds. Answers when, and whether for the first time; nothing, where there is no room. */
    async claim(name: string, who: Who, size: number, unheld: number) {
      const claim = (but: string[]) => write((t) => claiming(t, name, who, size, unheld, but));
      // which are held reads every doc: it is asked outside a write, and only where all they have kept is too much
      return (await claim([])) ?? claim(await read(heldIn));
    },
    /** Take back a claim whose bytes couldn't be kept. */
    unclaim: (name: string, at: number) =>
      write((t) => of(t.rows(`delete from catboat_file where name = $1 and unheld = $2`, name, at))),
    /** Find which files no doc holds, and since when. Answers those to sweep, and those a sweep left half done. */
    due: (before: number) =>
      write(function* (t) {
        // a store that keeps no file has nothing to ask its docs
        const any = (yield* of(t.rows(`select 1 from catboat_file limit 1`))).length > 0;
        const held = JSON.stringify(any ? yield* heldIn(t) : []);
        const names = yield* of(
          t.rows<{ name: string }>(
            `select name from catboat_file where unheld <= $2 and name not in ${t.names(1)}
             union select name from catboat_sweeping`,
            ...[held, before],
          ),
        );
        const free = `update catboat_file set unheld = null where unheld is not null and name in ${t.names(1)}`;
        yield* of(t.rows(free, held));
        const mark = `update catboat_file set unheld = $2 where unheld is null and name not in ${t.names(1)}`;
        yield* of(t.rows(mark, held, Date.now()));
        return names.map((f) => f.name);
      }),
    needed: (name: string, before: number) => read((t) => needed(t, name, before)),
    /** Take a file's record away, unless it is needed. Answers whether it is gone. */
    forget: (name: string, before: number) =>
      write(function* (t) {
        if (yield* needed(t, name, before)) return false;
        yield* of(t.rows(`delete from catboat_file where name = $1`, name));
        return true;
      }),
    /** Whether a sweep has copied a file; `copied` says it has, and `swept` that the copy is gone. */
    isCopied: (name: string) =>
      read(function* (t) {
        return (yield* of(t.rows(`select 1 from catboat_sweeping where name = $1`, name))).length > 0;
      }),
    copied: (name: string) => write((t) => of(t.rows(`insert into catboat_sweeping (name) values ($1)`, name))),
    swept: (name: string) => write((t) => of(t.rows(`delete from catboat_sweeping where name = $1`, name))),
  };
}
