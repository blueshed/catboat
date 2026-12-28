// The files of an app: made once, with the docs that hold them, the store they are kept in and the record of them, and then
// asked to keep a file or to give one. It is told who asks, and settles what they may have. It knows no request: the
// route (`files.ts`) asks it for a browser, and for an agent.
import { readBounded } from "../../runtime/bounded-body.ts";
import { hourly } from "../../runtime/hourly.ts";
import type { Catboat } from "../../runtime/loop.ts";
import { ANYONE, type Kept, type Store, type Who } from "../../store/store.ts";
import { logged, OutOfReach } from "../../store/write.ts";
import { type FileStore, recordIn } from "./record.ts";

const MiB = 1024 * 1024;
const DAY = 24 * 60 * 60_000;

/** A file's name: `file:`, its content's sha256, and how the name it came with ended. */
const NAME = /^file:[0-9a-f]{64}\.[a-z0-9]{1,8}$/;
/** What the store calls it. */
const keyOf = (name: string) => name.slice(5);
/** Where the store has its copy, while it is swept. */
const copyOf = (key: string) => `${key}.sweeping`;
const typeOf = (key: string) => Bun.file(key).type;

/** A file in the store, or its copy where a sweep was stopped before it put the file back. */
export async function openKept(store: Store, key: string): Promise<Kept | null> {
  for (const file of [store.file(key), store.file(copyOf(key))]) if (await file.exists()) return file;
  return null;
}

/** Do something at the store of files. What goes wrong there is known from anything else that does. What it gives is read as it
 * is sent, so one that fails partway through a file ends that answer there. */
const atStore = <T>(work: () => Promise<T>) =>
  Promise.try(work).catch((cause: unknown) => {
    throw new OutOfReach("the store of files didn't answer", { cause });
  });

/** Options for `files()`. */
export type FilesOptions = {
  /** The most bytes one file may be (default: 8 MiB). */
  max?: number;
  /** Whether a link in the address (`?link=…`) is taken (default: where any page is a guest's, `s.guest()`). */
  guest?: boolean;
  /** Whether a file said to `anyone` is given to whoever asks (default: `s.publicFiles()`). */
  publicFiles?: boolean;
  /** The most bytes one person may have kept that no doc holds yet (default: 64 MiB). */
  unheld?: number;
  /** How long (ms) a file no doc holds is kept before it is swept, at a start and every hour after (default: as
   * SWEEP_FILES says). */
  after?: number;
};

/** How long a file no doc holds is kept before it is swept: the days SWEEP_FILES says, or for good, unsaid. */
function wait(days = process.env.SWEEP_FILES) {
  if (!days) return Infinity;
  if (!(Number(days) > 0 && Number.isFinite(Number(days))))
    throw new Error(`SWEEP_FILES is a number of days, more than none: it says "${days}"`);
  return Number(days) * DAY;
}

/** Why a file isn't kept: it is bigger than one may be; there is nothing in it; or they have kept all they may that no doc
 * holds. */
type NotKept = "big" | "empty" | "full";

/** A file given: what it is, what its doc calls it, and whether that is a doc of theirs, or one said to anyone. */
export type Given = { kept: Kept; key: string; type: string; called: string | null; theirs: boolean };

/** The files of an app, as `keptFiles` answers them. */
export type Files = ReturnType<typeof keptFiles>;

/** The files of `s`, kept in `store`, and swept there. */
export function keptFiles(
  s: Catboat,
  store: Store,
  its: FileStore,
  { max = 8 * MiB, publicFiles = s.publicFiles(), unheld = 64 * MiB, after = wait() }: FilesOptions,
) {
  const records = recordIn(its);

  /** What is being done to a file at the store, by its name: kept, or swept. Answers whether it is kept after. */
  const underWay = new Map<string, Promise<boolean>>();
  async function during(name: string, work: () => Promise<boolean>) {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    underWay.set(name, promise);
    let kept = false;
    try {
      return (kept = await work());
    } finally {
      underWay.delete(name);
      resolve(kept);
    }
  }

  /** Take away a file nothing needs. It is copied beside first, and that recorded, so if a doc comes to hold it
   * meanwhile it is put back, by this sweep or, where this one fails or stops, by the next. */
  async function sweepOne(name: string, before: number) {
    const key = keyOf(name);
    const copy = (from: string, to: string) =>
      new Response(store.file(from).stream()).bytes().then((b) => store.file(to).write(b, { type: typeOf(key) }));
    // a file is asked for anew each time: one of Bun's remembers whether it was there
    const has = (at: string) => store.file(at).exists();
    if (!(await records.isCopied(name))) {
      if (!(await has(key))) return void (await records.forget(name, before));
      if (await records.needed(name, before)) return;
      await copy(key, copyOf(key));
      await records.copied(name);
    }
    if (!(await records.needed(name, before)) && (await has(key))) await store.file(key).delete();
    const gone = await records.forget(name, before);
    if (await has(copyOf(key))) {
      if (!gone) await copy(copyOf(key), key);
      await store.file(copyOf(key)).delete();
    }
    await records.swept(name);
  }
  async function sweep() {
    // for good (`Infinity`) is before any file was kept
    const before = Math.max(Math.floor(Date.now() - after), -1);
    for (const name of await records.due(before)) {
      if (underWay.has(name)) continue;
      await during(name, async () => {
        await sweepOne(name, before).catch((e) => logged(`sweeping ${name} failed, to be tried again:`, e));
        return false;
      });
    }
  }
  hourly(s, "sweeping the files", () => its.alone(sweep));

  /** Keep what is sent, and answer its name, for a page to write into a thing. It ends as what it was `called` did. Its name is
   * its content's, so the same file sent twice is kept once. */
  async function keep(
    me: Who,
    called: string,
    sent: ReadableStream<Uint8Array>,
  ): Promise<{ name: string } | { no: NotKept }> {
    const bytes = await readBounded(sent, max);
    if (!bytes) return { no: "big" };
    if (!bytes.length) return { no: "empty" };
    const ext = /\.([a-z0-9]{1,8})$/i.exec(called)?.[1]?.toLowerCase() ?? "bin";
    const key = `${Bun.SHA256.hash(bytes, "hex")}.${ext}`;
    const name = `file:${key}`;
    // the same file on its way does for this one too, unless it fails; and one being swept is kept again after
    while (underWay.has(name)) if (await underWay.get(name)) return { name };
    const done = await during(name, async () => {
      const claim = await records.claim(name, me, bytes.length, unheld);
      if (!claim) return false;
      try {
        await atStore(async () => {
          const file = store.file(key);
          if (!(await file.exists())) await file.write(bytes, { type: typeOf(key) });
        });
      } catch (e) {
        if (claim.fresh) await records.unclaim(name, claim.at);
        throw e;
      }
      return true;
    });
    return done ? { name } : { no: "full" };
  }

  /** A file, through a doc that holds it, as the store (or its copy, `on`) says the doc: to them (`me`), or to anyone. None,
   * where it isn't there or isn't theirs. */
  async function give(me: Who | null, doc: string, name: string, on = s): Promise<Given | null> {
    if (!NAME.test(name)) return null;
    const theirs = me != null && (await on.holds(me, doc, name));
    if (!theirs && !(publicFiles && (await on.holds(ANYONE, doc, name)))) return null;
    // called what the doc says to whom it is let out: a member's own words, or anyone's. Asked before the store is, as
    // a copy may be closed while it answers
    const called = await on.called(theirs ? me : ANYONE, doc, name);
    const key = keyOf(name);
    const kept = await atStore(() => openKept(store, key));
    return kept && { kept, key, type: typeOf(key), called, theirs };
  }

  return { keep, give };
}
