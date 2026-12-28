// An app's files: keep one, give one back to somebody who may read it, and clear away those nothing refers to any more.
//
// This is the part that knows the rules. It is told who is asking and never sees a request, so the route (`files.ts`) uses it
// for a browser and for an agent alike, and a test can use it with no server.
import { readBounded } from "../../runtime/bounded-body.ts";
import { hourly } from "../../runtime/feature.ts";
import type { Catboat } from "../../runtime/loop.ts";
import { ANYONE, type Kept, type Store, type Who } from "../../store/store.ts";
import { logged, OutOfReach } from "../../store/write.ts";
import { type FileStore, recordIn } from "./record.ts";

const MiB = 1024 * 1024;
const DAY = 24 * 60 * 60_000;

/** A file's name is `file:`, the sha256 of its content, and the extension it was sent with. Its key in the store is the same
 * without `file:`. */
const NAME = /^file:[0-9a-f]{64}\.[a-z0-9]{1,8}$/;
const keyOf = (name: string) => name.slice("file:".length);
const typeOf = (key: string) => Bun.file(key).type;
/** Where a sweep puts its copy of a file while it takes the file away. */
const copyOf = (key: string) => `${key}.sweeping`;

/** Options for `files()`. */
export type FilesOptions = {
  /** The most bytes one file may have (default: 8 MiB). */
  max?: number;
  /** Whether a link in the address (`?link=…`) is taken (default: where the app has a guest page, `s.guest()`). */
  guest?: boolean;
  /** Whether anyone may read a file that a public doc refers to (default: `s.publicFiles()`). */
  publicFiles?: boolean;
  /** The most bytes one person may have kept that no doc refers to yet (default: 64 MiB). */
  unheld?: number;
  /** How long (ms) a file that no doc refers to is kept. Files are swept at the start and every hour after (default: the days
   * that SWEEP_FILES says, or for good). */
  after?: number;
};

/** A file somebody may read: its bytes, its key and type, its title in the doc that refers to it, and whether they may read it
 * only because that doc is public. */
export type FoundFile = { kept: Kept; key: string; type: string; title: string | null; isPublic: boolean };

/** What `keep` answers: the file's name, or why it wasn't kept. `noRoom` is too much kept that no doc refers to yet. */
type KeepResult = { name: string } | { refused: "tooBig" | "empty" | "noRoom" };

/** An app's files, as `keptFiles` makes them. */
export type Files = ReturnType<typeof keptFiles>;

/** The files of the app `s`: their bytes in `store`, and the record of who kept each in `database`. */
export function keptFiles(
  s: Catboat,
  store: Store,
  database: FileStore,
  { max = 8 * MiB, publicFiles = s.publicFiles(), unheld = 64 * MiB, after = sweepAfter() }: FilesOptions,
) {
  const records = recordIn(database);
  const busy = oneAtATime();
  hourly(s, "sweeping the files", () => database.alone(sweep));

  /** Keep a file, and answer the name for a thing to refer to it by. The name comes from the content, so the same file sent
   * twice is kept once. */
  async function keep(who: Who, filename: string, body: ReadableStream<Uint8Array>): Promise<KeepResult> {
    const bytes = await readBounded(body, max);
    if (!bytes) return { refused: "tooBig" };
    if (!bytes.length) return { refused: "empty" };
    const extension = /\.([a-z0-9]{1,8})$/i.exec(filename)?.[1]?.toLowerCase() ?? "bin";
    const key = `${Bun.SHA256.hash(bytes, "hex")}.${extension}`;
    const name = `file:${key}`;

    // if somebody else is sending this same file, theirs will do. If it fails, or was being swept, this one is kept after it
    while (busy.has(name)) if (await busy.keptBy(name)) return { name };

    const kept = await busy.during(name, async () => {
      // recorded before its bytes are stored, so that several sent at once all count towards what one person may keep
      const claim = await records.claim(name, who, bytes.length, unheld);
      if (!claim) return false;
      try {
        await inStore(async () => {
          const file = store.file(key);
          if (!(await file.exists())) await file.write(bytes, { type: typeOf(key) });
        });
      } catch (e) {
        if (claim.fresh) await records.unclaim(name, claim.at);
        throw e;
      }
      return true;
    });
    return kept ? { name } : { refused: "noRoom" };
  }

  /** The file `name`, if `doc` refers to it and they may read that doc, or anyone may. `app` is what to read the doc from: the
   * app itself, or a Preview's copy of it. */
  async function give(who: Who | null, doc: string, name: string, app = s): Promise<FoundFile | null> {
    if (!NAME.test(name)) return null;
    const isTheirs = who != null && (await app.holds(who, doc, name));
    if (!isTheirs && !(publicFiles && (await app.holds(ANYONE, doc, name)))) return null;
    // read before the store is asked, as a Preview may close while the store answers
    const title = await app.called(isTheirs ? who : ANYONE, doc, name);
    const key = keyOf(name);
    const kept = await inStore(() => openKept(store, key));
    return kept && { kept, key, type: typeOf(key), title, isPublic: !isTheirs };
  }

  /** Take away every file that no doc has referred to for `after`. */
  async function sweep() {
    // where files are kept for good (`Infinity`), a time before any file was kept
    const before = Math.max(Math.floor(Date.now() - after), -1);
    for (const name of await records.due(before)) {
      if (busy.has(name)) continue;
      await busy.during(name, async () => {
        await sweepOne(name, before).catch((e) => logged(`sweeping ${name} failed, to be tried again:`, e));
        return false;
      });
    }
  }

  /** Take one file away. A doc may come to refer to it at any moment until its record is gone, and the store and the database
   * can't be changed in one step. So the file is copied first, and the copy recorded: if the file turns out to be needed it is
   * put back from the copy, by this sweep, or by the next if this one stops partway. What is there if it stops:
   *
   *   after the copy is made       the file and its copy. The next sweep begins again
   *   after the copy is recorded   the same, and the next sweep goes on from here, without copying
   *   after the file is deleted    its copy alone, which is given in its place (`openKept`) until the next sweep ends this
   *   after its record is gone     its copy alone, which nothing refers to, and the next sweep deletes */
  async function sweepOne(name: string, before: number) {
    const key = keyOf(name);
    // asked for afresh each time, as one of Bun's files remembers whether it was there
    const exists = (at: string) => store.file(at).exists();
    const copy = async (from: string, to: string) => {
      const bytes = await new Response(store.file(from).stream()).bytes();
      await store.file(to).write(bytes, { type: typeOf(key) });
    };

    if (!(await records.isCopied(name))) {
      if (!(await exists(key))) return void (await records.forget(name, before));
      if (await records.needed(name, before)) return;
      await copy(key, copyOf(key));
      await records.copied(name);
    }
    if (!(await records.needed(name, before)) && (await exists(key))) await store.file(key).delete();
    const gone = await records.forget(name, before);
    if (await exists(copyOf(key))) {
      if (!gone) await copy(copyOf(key), key);
      await store.file(copyOf(key)).delete();
    }
    await records.swept(name);
  }

  return { keep, give };
}

/** A file in the store; or its copy, where a sweep stopped before it put the file back. */
export async function openKept(store: Store, key: string): Promise<Kept | null> {
  for (const file of [store.file(key), store.file(copyOf(key))]) if (await file.exists()) return file;
  return null;
}

/** Ask the store of files for something. If it fails, the error says that the store is out of reach, which the route answers
 * with a 503. */
const inStore = <T>(work: () => Promise<T>) =>
  Promise.try(work).catch((cause: unknown) => {
    throw new OutOfReach("the store of files didn't answer", { cause });
  });

/** How long a file that no doc refers to is kept: the days SWEEP_FILES says, or for good where it says none. */
function sweepAfter(days = process.env.SWEEP_FILES) {
  if (!days) return Infinity;
  if (!(Number(days) > 0 && Number.isFinite(Number(days))))
    throw new Error(`SWEEP_FILES is a number of days, more than none: it says "${days}"`);
  return Number(days) * DAY;
}

/** Work on files, one piece of work at a time for each name. Each piece answers whether its file is kept when it is done. */
function oneAtATime() {
  const working = new Map<string, Promise<boolean>>();
  return {
    has: (name: string) => working.has(name),
    /** Wait for the work on this file, and answer whether it left the file kept. */
    keptBy: (name: string) => working.get(name),
    async during(name: string, work: () => Promise<boolean>) {
      const { promise, resolve } = Promise.withResolvers<boolean>();
      working.set(name, promise);
      let kept = false;
      try {
        return (kept = await work());
      } finally {
        working.delete(name);
        resolve(kept);
      }
    },
  };
}
