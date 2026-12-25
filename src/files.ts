// Files. A thing holds one by its name, `file:<sha256>.<ext>`, one of its fields like any other; and a file is let out
// through a doc that holds it, to whoever that doc is said to. So who reads a file is the view's to say, as who reads
// anything is: said to `anyone`, it is let out to whoever asks, with no link.
// Where files are kept is a store: a folder (`folder(path)`), or S3 (`Bun.s3`, or an `S3Client` of your own). There a file
// is `<sha256>.<ext>`; everywhere else it goes by its one name.
// Each file kept is recorded in `catboat_file`, by whom and when: one that no doc holds counts against its keeper,
// so far and no further. It is kept for good, unless SWEEP_FILES says how many days after it was last held (or kept)
// it is swept.
import type { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";

import type { BunRequest } from "bun";

import { ANYONE, type Catboat, type Who } from "./catboat.ts";
import { hourly } from "./hourly.ts";
import { inSqlite, type InWrite } from "./in-write.ts";
import { has, migrations } from "./migrations.ts";
import { here, whileUp } from "./page-routes.ts";
import { now, of, type Soon, type Step } from "./step.ts";
import { isLocalDocStore, logged, type SqliteDocStore } from "./store.ts";

/** A file as it is kept: what a store gives for a name, and what Bun's own files and S3's are. */
type Kept = {
  exists(): Promise<boolean>;
  write(data: Uint8Array, options?: object): Promise<number>;
  stream(): ReadableStream;
  delete(): Promise<void>;
};

/** Where files are kept: anything that gives a file by its name, as `Bun.s3` does. */
export type Store = { file(name: string): Kept };

/** A folder to keep files in, made when the first is kept. */
export const folder = (path: string): Store => ({ file: (name) => Bun.file(`${path}/${name}`) });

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

/** What a stream gives, read no further than `max` bytes: `null` where there are more. */
export async function readBounded(stream: ReadableStream<Uint8Array>, max: number): Promise<Buffer | null> {
  // a reader of its own: `for await` asks for a chunk more than it gives
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

/** Whether what a browser has (`If-None-Match`: `*`, or a list of tags, weak ones too) is this. */
const ifNoneMatch = (header: string, etag: string) =>
  header.trim() === "*" || !!header.match(/"[^"]*"/g)?.includes(etag);

/** What a browser may show where it stands: anything else is taken down to be opened. */
const SHOWN = /^(image|audio|video)\//;
/** What a name may not have in it, where it is a header's and then a file's: a control character, one that turns the
 * words round (a name could be made to look as if it ended otherwise), a quote or a slash: each, with the spaces by
 * it, is one space. */
const UNSAFE = /[\p{Cc}\p{Bidi_Control}"/\\\s]+/gu;
/** The most characters of a name that are sent. */
const LONG = 120;
const MiB = 1024 * 1024;
const DAY = 24 * 60 * 60_000;

/** How long a file no doc holds is kept before it is swept: the days SWEEP_FILES says, or for good, unsaid. */
function wait(days = process.env.SWEEP_FILES) {
  if (!days) return Infinity;
  if (!(Number(days) > 0 && Number.isFinite(Number(days))))
    throw new Error(`SWEEP_FILES is a number of days, more than none: it says "${days}"`);
  return Number(days) * DAY;
}

/** How a file is let out: shown or taken down, and by what name, where its doc says one (`called`). It ends as the
 * file does, whatever the name says. Sent twice (RFC 6266): in ASCII, and whole, which a browser takes first. */
function disposition(how: "inline" | "attachment", called: string | null, key: string) {
  const ext = key.slice(key.indexOf("."));
  let name = (called ?? "").replace(UNSAFE, " ").trim();
  if (name.toLowerCase().endsWith(ext)) name = name.slice(0, -ext.length).trim();
  if (!name) return how;
  name = [...name].slice(0, LONG).join("") + ext;
  const whole = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${how}; filename="${name.replace(/[^ -~]|%/gu, "_")}"; filename*=UTF-8''${whole}`;
}

/** Make `catboat_file` and `catboat_sweeping`, or bring forward a store that has them by the names they had before 0.4.
 * `files()` calls it. */
export function fileTables(db: Database) {
  const step = migrations(db);
  step("a kept file says since when nothing holds it", () => {
    if (has(db, "kept_file") && !has(db, "kept_file", "unheld") && !has(db, "catboat_file"))
      db.run(`alter table kept_file add column unheld integer`);
  });
  step("catboat's own file tables are catboat_file and catboat_sweeping", () => {
    if (has(db, "kept_file") && !has(db, "catboat_file")) {
      db.run(`drop index if exists kept_file_who;
        alter table kept_file rename to catboat_file;
        update catboat_file set name = 'file:' || name where name not glob 'file:*'`);
    }
    if (has(db, "sweeping_file") && !has(db, "catboat_sweeping")) {
      db.run(`alter table sweeping_file rename to catboat_sweeping;
        update catboat_sweeping set name = 'file:' || name where name not glob 'file:*'`);
    }
  });
  step("catboat's file tables", () => {
    // each file kept: who kept it first, how big, and when; and since when no doc has held it, as a sweep found
    // (kept, none yet; null, one does)
    db.run(`create table if not exists catboat_file (name text primary key, who not null, size integer not null,
      at integer not null, unheld integer)`);
    db.run(`create index if not exists catboat_file_who on catboat_file (who)`);
    // each file a sweep has copied and not done with, so one that stops partway is finished by the next
    db.run(`create table if not exists catboat_sweeping (name text primary key)`);
  });
}

/** What a pass opens: files, the code of an app's page, or the copy of the store an assembly is tried on. */
type PassScope = "file" | "code" | "try";

/** A pass given: who it is for, whether what gave it holds still (`holds`), when it ends, what it opens, and the copy
 * of the app it is for, if it is a copy's. */
type Given = { who: Who; holds: () => boolean; until: number; scope: PassScope; copy?: Catboat };
/** The passes given, for each app. Kept here and nowhere else: a start forgets them. */
const given = new WeakMap<Catboat, Map<string, Given>>();
const passes = (s: Catboat) => given.get(s) ?? given.set(s, new Map()).get(s)!;

/** A pass: words that say who asks for a file or module, put in an address in place of a link (a link is never put in
 * another address), good while what gave it `holds`, for a while (minutes). Answers it, and when it ends. A copy's
 * reads through the copy's docs, and keeps nothing. */
export function pass(
  s: Catboat,
  who: Who,
  holds: () => boolean,
  minutes = 10,
  copy?: Catboat,
  scope: PassScope = "file",
) {
  const all = passes(s);
  for (const [p, { until }] of all) if (until < Date.now()) all.delete(p);
  const p = randomBytes(16).toString("hex");
  const until = Date.now() + minutes * 60_000;
  all.set(p, { who, holds, until, scope, copy });
  return { pass: p, until };
}

/** What a pass was given for, while it is good, if it opens one of these. */
export function heldPass(s: Catboat, token: string, ...scopes: PassScope[]) {
  const held = passes(s).get(token);
  return held && held.until > Date.now() && held.holds() && scopes.includes(held.scope) ? held : undefined;
}

/** Where a pass keeps a file and reads one: `NAME` is the file's name, and `DOC` the doc that holds it. */
export const addresses = (at: string, { pass, until }: { pass: string; until: number }) => ({
  keep: `${at}/file/NAME?pass=${pass}`,
  read: `${at}/file/NAME?doc=DOC&pass=${pass}`,
  until: new Date(until).toISOString(),
});

/** For the door (`mcp(s, words, paths(s))`): where an agent keeps a file and reads one, by a pass good for a while
 * (ten minutes) while the agent's link opens the door. */
export const paths =
  (s: Catboat, minutes = 10) =>
  (me: Who, at: string, link: string) =>
    addresses(
      at,
      pass(s, me, () => s.who(link, true) === me, minutes),
    );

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

/** Whose a pass is, and the copy of the app it reads through, if it is a copy's. */
type Bearer = { who: Who; copy?: Catboat };

/** What the record of the files kept asks of a store in its own way. */
export type FileStore = {
  /** Do some work in a write of its own; or ask something, and write nothing. */
  write: <T>(work: (t: InWrite) => Step<T>) => Promise<T>;
  read: <T>(work: (t: InWrite) => Step<T>) => Soon<T>;
  /** SQL for the `name` of each file some doc holds, as anyone sees it. */
  held: string;
  /** Sweep, where no other server is sweeping. */
  alone: (sweep: () => Promise<void>) => Promise<void>;
  /** Whose a pass to a file is, while it is good. */
  bearer: (pass: string) => Soon<Bearer | undefined>;
};

/** The record of the files kept (`catboat_file`), and of those a sweep has copied (`catboat_sweeping`): its rules, once for
 * every database. A file is needed while a doc holds it, or one has since `before`. */
function recordIn({ write, read, held }: FileStore) {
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

/** `/file/:name`, over either database: PUT keeps a file and answers its name; GET (or HEAD), with `?doc=…`,
 * gives one that doc holds, to them or to anyone. Who asks is the browser's link, the page's own carried one
 * (`?link=…`), or a pass (`?pass=…`). */
export function fileRoutes(
  s: Catboat,
  store: Store,
  { max = 8 * MiB, guest, publicFiles = s.publicFiles(), unheld = 64 * MiB, after = wait() }: FilesOptions,
  its: FileStore,
) {
  const records = recordIn(its);
  const no = (status: number, words: string) => new Response(words, { status });
  const shut = () => no(401, "That link opens nothing.");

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

  /** Keep what's sent, and answer its name, for the page to write into a thing. Its name is its content's, so the same
   * file sent twice is kept once. */
  async function keep(req: BunRequest<"/file/:name">, me: Who) {
    if (!here(req)) return no(403, "not from here");
    const bytes = await readBounded(req.body ?? new Blob().stream(), max);
    if (!bytes) return no(413, "that file is too big");
    if (!bytes.length) return no(400, "there is nothing in that file");
    const ext = /\.([a-z0-9]{1,8})$/i.exec(req.params.name)?.[1]?.toLowerCase() ?? "bin";
    const key = `${Bun.SHA256.hash(bytes, "hex")}.${ext}`;
    const name = `file:${key}`;
    const kept = () => new Response(name, { status: 201, headers: { location: `/file/${name}` } });
    // the same file on its way does for this one too, unless it fails; and one being swept is kept again after
    while (underWay.has(name)) if (await underWay.get(name)) return kept();
    const done = await during(name, async () => {
      const claim = await records.claim(name, me, bytes.length, unheld);
      if (!claim) return false;
      try {
        const file = store.file(key);
        if (!(await file.exists())) await file.write(bytes, { type: typeOf(key) });
      } catch (e) {
        if (claim.fresh) await records.unclaim(name, claim.at);
        throw e;
      }
      return true;
    });
    if (done) return kept();
    return no(413, "you have kept that much that nothing holds yet: put what you have kept in a thing first");
  }

  /** A file, through a doc that holds it, as the store (or its copy, `on`) says the doc: to them, or to anyone. Not
   * there, or not theirs, is the one answer; and whoever has no link (`me`, null) is told that alone. */
  async function give(req: BunRequest<"/file/:name">, me: Who | null, doc: string, on = s) {
    const { name } = req.params;
    const none = () => (me == null ? shut() : no(404, "there is no such file"));
    if (!NAME.test(name)) return none();
    const theirs = me != null && (await on.holdsAsync(me, doc, name));
    if (!theirs && !(publicFiles && (await on.holdsAsync(ANYONE, doc, name)))) return none();
    // called what the doc says to whom it is let out: a member's own words, or anyone's. Asked before the store is, as
    // a copy may be closed while it answers
    const called = await on.calledAsync(theirs ? me : ANYONE, doc, name);
    const key = keyOf(name);
    const kept = await openKept(store, key);
    if (!kept) return none();
    const type = typeOf(key);
    const how = SHOWN.test(type) ? "inline" : "attachment";
    const disp = disposition(how, called, key);
    const headers: Record<string, string> = { "content-disposition": disp };
    // its name is its content: it never changes, so the browser that has it needn't ask again
    if (theirs) headers["cache-control"] = "private, max-age=31536000, immutable";
    else {
      // one said to anyone is asked for each time, so it is given no more once it isn't said; its tag is of what it is
      // called too, so a new name is heard
      const etag = disp === how ? `"${key}"` : `"${key}-${Bun.hash(disp).toString(16)}"`;
      Object.assign(headers, { "cache-control": "no-cache", etag });
      if (ifNoneMatch(req.headers.get("if-none-match") ?? "", etag))
        return new Response(null, { status: 304, headers });
    }
    return new Response(req.method === "HEAD" ? null : kept.stream(), {
      headers: {
        ...headers,
        "content-type": type,
        // whatever it is, it is never this site's own page: it runs nothing, and is what its name says
        "content-security-policy": "sandbox; default-src 'none'",
        "x-content-type-options": "nosniff",
        // and where it was asked from is nobody else's to learn: its address may say a link, or a pass
        "referrer-policy": "no-referrer",
      },
    });
  }

  return {
    "/file/:name": whileUp(s, async (req: BunRequest<"/file/:name">) => {
      const at = new URL(req.url).searchParams;
      const pass = at.get("pass");
      const held = pass == null ? undefined : await its.bearer(pass);
      const me = pass == null ? await s.whoOfAsync(req, guest ?? s.guest()) : (held?.who ?? null);
      if (req.method === "GET" || req.method === "HEAD") return await give(req, me, at.get("doc") ?? "", held?.copy);
      if (me == null) return shut();
      if (req.method === "PUT")
        return held?.copy ? no(403, "a file isn't kept while an assembly is tried") : await keep(req, me);
      return new Response("a file is GET, HEAD or PUT", { status: 405, headers: { allow: "GET, HEAD, PUT" } });
    }),
  };
}

/** The route to spread into `Bun.serve({ routes: { ...files(s, store) } })` (or pass via `app(db, sql, { files })`). */
export function files(s: Catboat, store: Store, options: FilesOptions = {}) {
  if (isLocalDocStore(s.store)) fileTables(s.db);
  return fileRoutes(s, store, options, {
    write: (work) => (s.store as SqliteDocStore).mutate((db) => now(work(inSqlite(db)))),
    read: (work) => now(work(inSqlite(s.db))),
    held: `select distinct f.atom name from docs d, json_tree(d.fields) f where f.atom glob 'file:*'`,
    // a store on SQLite is one server's
    alone: (sweep) => sweep(),
    bearer: (pass) => heldPass(s, pass, "file", "try"),
  });
}
