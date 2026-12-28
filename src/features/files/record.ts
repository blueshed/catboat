// Who kept each file, and when, in the table `catboat_file`; and which files a sweep has copied and not finished with, in
// `catboat_sweeping`. The SQL here is the same for SQLite and PostgreSQL. What differs between them is a `FileStore`, one for
// each, in `sqlite/` and `postgres/`.
//
// `$1`, `$2`… are what is asked with, in order. `yield*` waits for an answer on PostgreSQL, and has it at once on SQLite, whose
// transactions can't wait (`src/store/in-write.ts`).
import type { Catboat } from "../../runtime/loop.ts";
import { type InWrite, type Step, waitFor } from "../../store/in-write.ts";
import type { Who } from "../../store/store.ts";

/** Whose a pass is, and which copy of the app it reads, where it was made in a Preview. */
type Bearer = { who: Who; copy?: Catboat };

/** What files need of a database that SQLite and PostgreSQL do differently. */
export type FileStore = {
  /** Do some work in a transaction. */
  write: <T>(work: (t: InWrite) => Step<T>) => Promise<T>;
  /** Ask something, and change nothing. */
  read: <T>(work: (t: InWrite) => Step<T>) => Promise<T>;
  /** SQL for the `name` of every file that any doc refers to. */
  held: string;
  /** Sweep, unless another server is sweeping. */
  alone: (sweep: () => Promise<void>) => Promise<void>;
  /** Whose a pass to the files is, while it lasts. */
  bearer: (pass: string) => Promise<Bearer | undefined>;
};

/** The record of an app's files, as `recordIn` makes it. */
export type FileRecord = ReturnType<typeof recordIn>;

/** The record of an app's files, in its database. A file is held while a doc refers to it. Its `unheld` is since when none has:
 * from when it was kept, or from when a sweep found it so; and null while one does. */
export function recordIn({ write, read, held }: FileStore) {
  /** The names of the files that docs refer to. This reads every doc, so it is asked only when nothing cheaper will do. */
  function* heldFiles(t: InWrite): Step<string[]> {
    return (yield* waitFor(t.rows<{ name: string }>(held))).map((file) => file.name);
  }

  /** Whether a file must stay: a doc refers to it, or has since `before`. */
  function* isNeeded(t: InWrite, name: string, before: number): Step<boolean> {
    const [file] = yield* waitFor(
      t.rows<{ recent: number | boolean }>(
        `select unheld is null or unheld > $2 as recent from catboat_file where name = $1`,
        name,
        before,
      ),
    );
    return !!file && (!!file.recent || (yield* heldFiles(t)).includes(name));
  }

  /** Record a file, if what this person has kept that no doc refers to leaves room for it. What is in `notCounted` doesn't
   * count towards that. */
  function* addFile(t: InWrite, name: string, who: Who, size: number, limit: number, notCounted: string[]) {
    const at = Date.now();
    if ((yield* waitFor(t.rows(`select 1 from catboat_file where name = $1`, name))).length) {
      // kept again, so the time until it is swept starts again
      yield* waitFor(t.rows(`update catboat_file set unheld = $2 where name = $1 and unheld is not null`, name, at));
      return { at, fresh: false };
    }
    const person = t.asWho(who);
    const [total] = yield* waitFor(
      t.rows<{ size: number | string }>(
        `select coalesce(sum(size), 0) as size from catboat_file where who in ($1, $2) and name not in ${t.listParam(3)}`,
        ...person,
        JSON.stringify(notCounted),
      ),
    );
    if (Number(total!.size) + size > limit) return undefined;
    yield* waitFor(
      t.rows(
        `insert into catboat_file (name, who, size, at, unheld) values ($1, $2, $3, $4, $4)`,
        name,
        person[0],
        size,
        at,
      ),
    );
    return { at, fresh: true };
  }

  return {
    /** Record that a file is kept. Answers when, and whether it is new (`fresh`); or nothing, where there is no room for it. */
    async claim(name: string, who: Who, size: number, limit: number) {
      // everything they have kept is counted first, as that is quick. Only if it is too much are the docs read, outside the
      // transaction, to leave out what they refer to
      const claim = (notCounted: string[]) => write((t) => addFile(t, name, who, size, limit, notCounted));
      return (await claim([])) ?? claim(await read(heldFiles));
    },

    /** Take back a claim, as the file's bytes couldn't be stored. A new file's `unheld` is when it was claimed, so if that has changed
     * since, a doc refers to it or somebody has sent it again, and the record stays. */
    unclaim: (name: string, at: number) =>
      write((t) => waitFor(t.rows(`delete from catboat_file where name = $1 and unheld = $2`, name, at))),

    /** The files to sweep: those that no doc has referred to since `before`, and those that a sweep left unfinished. It also
     * brings every file's `unheld` up to date. */
    due: (before: number) =>
      write(function* (t) {
        // an app that has kept no file has no need to read its docs
        const any = (yield* waitFor(t.rows(`select 1 from catboat_file limit 1`))).length > 0;
        const heldNames = JSON.stringify(any ? yield* heldFiles(t) : []);
        const due = yield* waitFor(
          t.rows<{ name: string }>(
            `select name from catboat_file where unheld <= $2 and name not in ${t.listParam(1)}
             union select name from catboat_sweeping`,
            heldNames,
            before,
          ),
        );
        const nowHeld = `update catboat_file set unheld = null where unheld is not null and name in ${t.listParam(1)}`;
        yield* waitFor(t.rows(nowHeld, heldNames));
        const nowUnheld = `update catboat_file set unheld = $2 where unheld is null and name not in ${t.listParam(1)}`;
        yield* waitFor(t.rows(nowUnheld, heldNames, Date.now()));
        return due.map((file) => file.name);
      }),

    needed: (name: string, before: number) => read((t) => isNeeded(t, name, before)),

    /** Take a file off the record, unless it is needed. Answers whether it is off. */
    forget: (name: string, before: number) =>
      write(function* (t) {
        if (yield* isNeeded(t, name, before)) return false;
        yield* waitFor(t.rows(`delete from catboat_file where name = $1`, name));
        return true;
      }),

    /** Whether a sweep has copied this file and not finished with it. `copied` records that it has, and `swept` that it is
     * done. */
    isCopied: (name: string) =>
      read(function* (t) {
        return (yield* waitFor(t.rows(`select 1 from catboat_sweeping where name = $1`, name))).length > 0;
      }),
    copied: (name: string) => write((t) => waitFor(t.rows(`insert into catboat_sweeping (name) values ($1)`, name))),
    swept: (name: string) => write((t) => waitFor(t.rows(`delete from catboat_sweeping where name = $1`, name))),
  };
}
