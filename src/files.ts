import type { Database } from "bun:sqlite";

// Files. A thing holds one by its name, `file:<sha256>.<ext>`, one of its fields like any other; and a file
// is let out through a doc that holds it, to whoever that doc is said to. So who reads a file is
// the view's to say, as who reads anything is: said to `anyone`, it is let out to whoever asks, with no link.
// Where files are kept is a store: a folder (`folder(path)`), or S3 (`Bun.s3`, or an `S3Client` of your own).
// Physical objects keep `<sha256>.<ext>` behind the storage adapter so existing files survive unchanged while SQL,
// routes and MCP use the one `file:<sha256>.<ext>` form everywhere.
// Each file kept is recorded in `catboat_file`, by whom and when: one that no doc holds counts against its keeper,
// so far and no further. It is kept for good, unless SWEEP_FILES says how many days after it was last held (or kept)
// it is swept.
import type { BunRequest } from "bun";

import { ANYONE, type Catboat, here, orUnavailable, unavailableResponse, type Who } from "./catboat.ts";
import { forward, has } from "./forward.ts";
import { isLocalDocStore, type SqliteDocStore } from "./store.ts";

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

/** A file's one public and relational name: `file:` followed by its content's sha256 and extension. */
const NAME = /^file:[0-9a-f]{64}\.[a-z0-9]{1,8}$/;
/** The physical key used in the underlying folder or S3 bucket (`<sha256>.<ext>`), keeping existing objects intact. */
const raw = (name: string) => name.slice(5);
const staging = (key: string) => `${key}.sweeping`;

/** Look up a kept object in `store`, falling back to its staged `.sweeping` copy if a sweep was interrupted. */
export async function openKept(store: Store, key: string): Promise<Kept | null> {
  const kept = store.file(key);
  if (await kept.exists()) return kept;
  const copy = store.file(staging(key));
  return (await copy.exists()) ? copy : null;
}

/** Read up to `max` bytes from a stream, cancelling the reader immediately on overflow (review 057, finding 2). */
export async function readBounded(stream: ReadableStream<Uint8Array>, max: number): Promise<Buffer | null> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, total);
      total += value.byteLength;
      if (total > max) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

/** RFC 9110 weak comparison for `If-None-Match` (handles `*`, weak `W/"..."`, comma lists, and commas inside quotes). */
export function ifNoneMatch(header: string | null, etag: string): boolean {
  if (!header) return false;
  let i = 0;
  while (i < header.length) {
    while (i < header.length && /[\s,]/.test(header[i]!)) i++;
    if (i >= header.length) break;
    const start = i;
    let inQuote = false;
    while (i < header.length && (inQuote || header[i] !== ",")) {
      if (header[i] === '"') inQuote = !inQuote;
      i++;
    }
    const token = header.slice(start, i).trim();
    if (token === "*" || (token.startsWith("W/") ? token.slice(2) : token) === etag) return true;
  }
  return false;
}
/** What a browser may show where it stands: anything else is taken down to be opened. */
const SHOWN = /^(image|audio|video)\//;
/** What a name may not have in it, where it is a header's and then a file's: a control character, one that turns the
 * words round (a name could be made to look as if it ended otherwise), a quote or a slash: each, with the spaces by
 * it, is one space. */
const UNSAFE = /[\p{Cc}\p{Bidi_Control}"/\\\s]+/gu;
/** The most characters of a name that are sent. */
const LONG = 120;
/** An hour, and a day. */
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** How long a file no doc holds is kept before it is swept: the days SWEEP_FILES says, or for good, unsaid. */
export function wait(days = process.env.SWEEP_FILES) {
  if (!days) return Infinity;
  if (!(Number(days) > 0 && Number.isFinite(Number(days))))
    throw new Error(`SWEEP_FILES is a number of days, more than none: it says "${days}"`);
  return Number(days) * DAY;
}

/** How a file is let out: shown or taken down, and by what name, where its doc says one (`called`). It ends as the
 * file does, whatever the name says. Sent twice (RFC 6266): in ASCII, and whole, which a browser takes first. */
export function disposition(how: "inline" | "attachment", called: string | null, file: string) {
  const ext = file.slice(file.indexOf("."));
  let name = (called ?? "").replace(UNSAFE, " ").trim();
  if (name.toLowerCase().endsWith(ext)) name = name.slice(0, -ext.length).trim();
  if (!name) return how;
  name = [...name].slice(0, LONG).join("") + ext;
  const whole = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${how}; filename="${name.replace(/[^ -~]|%/gu, "_")}"; filename*=UTF-8''${whole}`;
}

/** Ensure `catboat_file` and `catboat_sweeping` exist and bring 0.3.x `kept_file` / `sweeping_file` forward.
 * Call before `app()` when the app's tables declare `references catboat_file(name)`; `files()` also calls it. */
export function fileTables(db: Database) {
  const step = forward(db);
  // a file was swept a day after it was kept, if no doc held it then: one a view stopped saying for a moment went
  // (todo 109)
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
    // (kept, none yet; null, one does). A file kept before this record was is never swept
    db.run(`create table if not exists catboat_file (name text primary key, who not null, size integer not null,
      at integer not null, unheld integer)`);
    db.run(`create index if not exists catboat_file_who on catboat_file (who)`);
    // a file being taken away is copied here first, so a failure or stop before it is restored leaves its bytes
    db.run(`create table if not exists catboat_sweeping (name text primary key)`);
  });
}

/** Explicit scope restricting which routes may accept an issued pass (review 056, finding 6). */
export type PassScope = "file" | "code" | "try";

/** A pass given: who it is for, whether what gave it holds still (`holds`), when it ends, its permitted scope, and
 * the copy of the store it is for, if it is a copy's (`copy`). */
type Given = { who: Who; holds: () => boolean; until: number; scope: PassScope; copy?: Catboat };
/** The passes given, for each app. Kept here and nowhere else: a start forgets them. */
const given = new WeakMap<Catboat, Map<string, Given>>();
const passes = (s: Catboat) => given.get(s) ?? given.set(s, new Map()).get(s)!;

/** A pass: words that say who asks for a file or module, put in an address in place of a link (a link is never put in
 * another address), good while what gave it `holds`, for a while (minutes). Answers it, and when it ends. A copy's
 * (`scope = "try"`) reads a file or preview module through the copy's docs, and keeps none (review 023, review 056). */
export function pass(
  s: Catboat,
  me: Who,
  holds: () => boolean,
  minutes = 10,
  copy?: Catboat,
  scope: PassScope = copy ? "try" : "file",
) {
  const all = passes(s);
  for (const [p, { until }] of all) if (until < Date.now()) all.delete(p);
  const p = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex");
  const until = Date.now() + minutes * 60_000;
  all.set(p, { who: me, holds, until, scope, copy });
  return { pass: p, until };
}

/** Look up a still-valid pass issued for `s` matching `scope`, or undefined if unknown, expired, unheld, or wrong scope. */
export function heldPass(s: Catboat, token: string, scope?: PassScope) {
  const held = passes(s).get(token);
  return held && held.until > Date.now() && held.holds() && (!scope || held.scope === scope) ? held : undefined;
}

/** For the door (`mcp(s, words, paths(s))`): where an agent keeps a file and reads one. A path of its own,
 * good for a while (ten minutes) while the agent's link opens the door, that says who asks without saying their
 * link: a link is never put in another address. In it `NAME` is the file's name (`file:…`) and `DOC` the doc that holds it. */
export const paths =
  (s: Catboat, minutes = 10) =>
  (me: Who, at: string, link: string) => {
    // an agent's: good while its link opens the door
    const { pass: p, until } = pass(s, me, () => s.who(link, true) === me, minutes);
    return {
      keep: `${at}/file/NAME?pass=${p}`,
      read: `${at}/file/NAME?doc=DOC&pass=${p}`,
      until: new Date(until).toISOString(),
    };
  };

/** Options for `files()`. */
export type FilesOptions = {
  max?: number;
  guest?: boolean;
  /** Override whether `who = 'anyone'` files are served without auth (defaults to `s.publicFiles()`). */
  publicFiles?: boolean;
  unheld?: number;
  after?: number;
};

/** The route to spread into `Bun.serve({ routes: { ...files(s, store) } })` (or pass via `app(db, sql, { files })`).
 * `max` is the most bytes one file may be. `guest` defaults to `s.guest()` (set automatically whenever any page calls
 * `s.page(..., { guest: true })`), so `?link=…` only needs to be configured once (todo 267). `unheld` is the most
 * bytes one person may have kept that no doc holds yet, and `after` how long (ms) a file no doc holds is kept before
 * it is swept, at a start and every hour after: as SWEEP_FILES says, unless said here. */
export function files(
  s: Catboat,
  store: Store,
  { max = 8 * 1024 * 1024, guest, publicFiles, unheld = 64 * 1024 * 1024, after = wait() }: FilesOptions = {},
) {
  const allowPublic = publicFiles ?? s.publicFiles();
  const no = (status: number, words: string) => new Response(words, { status });
  const shut = () => no(401, "That link opens nothing.");
  const db = () => s.db;
  const sqliteStore = s.store as SqliteDocStore;
  const isLocal = isLocalDocStore(s.store);
  if (isLocal) fileTables(db());
  const run = <T>(work: (on: Database) => T): Promise<T> =>
    isLocal
      ? Promise.resolve(db().transaction(() => work(db()))())
      : sqliteStore.mutate(work as (on: Database) => never);
  /** The names of the files some doc holds, as anyone sees it: read once, of every doc. */
  const held = (cur: Database = db()) =>
    new Set(
      cur
        .query<{ name: string }, []>(
          `select distinct f.atom name from docs d, json_tree(d.fields) f where f.atom glob 'file:*'`,
        )
        .all()
        .map((f) => f.name),
    );
  /** How many bytes someone has kept, held or not: read of their own files alone. */
  const keeps = (me: Who) =>
    db().query<{ n: number }, [Who]>(`select coalesce(sum(size), 0) n from catboat_file where who = ?`).get(me)!.n;
  /** How many bytes someone has kept that no doc holds. */
  const loose = (me: Who) => {
    const holding = held();
    return db()
      .query<{ name: string; size: number }, [Who]>(`select name, size from catboat_file where who = ?`)
      .all(me)
      .reduce((n, f) => (holding.has(f.name) ? n : n + f.size), 0);
  };
  /** What is waited on the store for, by name: one upload per content name, and a sweep in flight. A sweep leaves
   * a file being kept be, and concurrent identical uploads share one reservation and one write (review 039). */
  const uploading = new Map<string, { keeper: string; size: number; done: Promise<boolean> }>();
  const sweeping = new Map<string, Promise<void>>();
  /** How many bytes a keeper has on their way to the store: they count against what they may keep unheld. */
  const coming = (keeper: string) => {
    let n = 0;
    for (const u of uploading.values()) if (u.keeper === keeper) n += u.size;
    return n;
  };
  const neededIn = (cur: Database, name: string, now: number) => {
    const row = cur
      .query<{ unheld: number | null }, [string]>(`select unheld from catboat_file where name = ?`)
      .get(name);
    return row != null && (held(cur).has(name) || row.unheld == null || row.unheld > now - after);
  };
  const isSweeping = (name: string) =>
    db().query<unknown, [string]>(`select 1 from catboat_sweeping where name = ?`).get(name);

  /** Take away each file no doc has held for long enough, as sweeps have found: one held again meanwhile stays.
   * Where none is taken away, since when is found all the same: said later, SWEEP_FILES goes by what is so. */
  async function sweep() {
    if (s.unavailable()) return;
    const now = Date.now();
    const { old, pending } = await run((cur) => {
      const old: string[] = [];
      // what the docs hold is read of everyone: not where no file is kept
      const holding = cur.query(`select 1 from catboat_file limit 1`).get() ? held(cur) : new Set<string>();
      const since = cur.query<unknown, [number | null, string]>(`update catboat_file set unheld = ? where name = ?`);
      for (const { name, unheld } of cur
        .query<{ name: string; unheld: number | null }, []>(`select name, unheld from catboat_file`)
        .all()) {
        if (holding.has(name)) unheld != null && since.run(null, name);
        else if (unheld == null) since.run(now, name);
        else if (unheld <= now - after) old.push(name);
      }
      const pending = cur
        .query<{ name: string }, []>(`select name from catboat_sweeping`)
        .all()
        .map((r) => r.name);
      return { old, pending };
    });
    for (const name of new Set([...pending, ...old])) {
      if (uploading.has(name) || sweeping.has(name)) continue;
      const key = raw(name);
      const kept = store.file(key);
      const copy = store.file(staging(key));
      const needed = () => neededIn(db(), name, now);
      let swept!: () => void;
      sweeping.set(name, new Promise<void>((done) => (swept = done)));
      let gone = false;
      try {
        // copy to a staging key and record it before deleting, so a failed restore or crash can recover
        if (!isSweeping(name)) {
          if (!(await kept.exists())) {
            await run((cur) => {
              if (!neededIn(cur, name, now)) cur.run(`delete from catboat_file where name = ?`, [name]);
            });
            continue;
          }
          if (needed()) continue;
          await copy.write(await new Response(kept.stream()).bytes(), { type: Bun.file(key).type });
          await run((cur) => cur.run(`insert into catboat_sweeping values (?)`, [name]));
        }
        if (!needed() && (await kept.exists())) {
          await kept.delete();
          gone = true;
        }
        let deleted = false;
        if (!needed()) {
          deleted = await run((cur) => {
            if (neededIn(cur, name, now)) return false;
            cur.run(`delete from catboat_file where name = ?`, [name]);
            return true;
          });
        }
        if (!deleted) {
          // re-open through store.file so a deleted handle (such as BunFile) cannot report stale existence
          const restore = store.file(key);
          const staged = store.file(staging(key));
          if ((gone || !(await restore.exists())) && (await staged.exists()))
            await restore.write(await new Response(staged.stream()).bytes(), { type: Bun.file(key).type });
        }
        const staged = store.file(staging(key));
        if (await staged.exists()) await staged.delete();
        await run((cur) => cur.run(`delete from catboat_sweeping where name = ?`, [name]));
      } catch (e) {
        console.error(`sweeping ${name} failed, to be tried again:`, e);
      } finally {
        sweeping.delete(name);
        swept();
      }
    }
  }
  // a sweep that fails is said, and tried again in an hour: nobody hears a timer's error, and it would stop the
  // server (review 021)
  let activeSweep: Promise<void> | undefined;
  const swept = () => {
    activeSweep = sweep()
      .catch((e) => console.error("sweeping the files failed, to be tried again:", e))
      .finally(() => (activeSweep = undefined));
  };
  swept();
  const timer = setInterval(swept, HOUR);
  timer.unref();
  s.onStop(async () => {
    clearInterval(timer);
    await activeSweep;
  });

  /** Keep what's sent, and answer its name (`file:<sha256>.<ext>`): for the page to write into a thing. Its name is
   * its content's, so the same file sent twice is kept once. */
  async function keep(req: BunRequest<"/file/:name">, me: Who) {
    if (!here(req)) return no(403, "not from here");
    if (Number(req.headers.get("content-length")) > max) return no(413, "that file is too big");
    // read as it comes, and no further than it may be: what it says of its own length may be nothing
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of req.body ?? []) {
      if ((size += part.length) > max) return no(413, "that file is too big");
      parts.push(part);
    }
    const bytes = Buffer.concat(parts);
    if (!bytes.length) return no(400, "there is nothing in that file");
    const ext = /\.([a-z0-9]{1,8})$/i.exec(req.params.name)?.[1]?.toLowerCase() ?? "bin";
    const key = `${new Bun.CryptoHasher("sha256").update(bytes).digest("hex")}.${ext}`;
    const name = `file:${key}`;
    const keeper = String(me);
    while (true) {
      // wait for any sweep first, so expiring another keeper's file cannot skip quota admission
      if (sweeping.has(name)) {
        await sweeping.get(name);
        continue;
      }
      // concurrent identical uploads share one reservation and wait for the same store write
      const active = uploading.get(name);
      if (active) {
        if (await active.done) break;
        continue;
      }
      // a file new to the store counts against who keeps it, until a doc holds it. Which are held is read of every
      // doc, so only when all they have kept would be past the limit (todo 115)
      const fresh = !db().query(`select 1 from catboat_file where name = ?`).get(name);
      const more = coming(keeper) + bytes.length;
      if (fresh && keeps(me) + more > unheld && loose(me) + more > unheld)
        return no(413, "you have kept that much that nothing holds yet: put what you have kept in a thing first");
      let finish!: (ok: boolean) => void;
      const done = new Promise<boolean>((resolve) => (finish = resolve));
      uploading.set(name, { keeper, size: fresh ? bytes.length : 0, done });
      let ok = false;
      try {
        const kept = store.file(key);
        if (!(await kept.exists())) await kept.write(bytes, { type: Bun.file(key).type });
        // recorded once it is kept: one the store failed to keep counts against nobody. Kept again while no doc
        // holds it, it is unheld from now, so it isn't swept as its name is given back (review 023)
        await run((cur) =>
          cur.run(
            `insert into catboat_file (name, who, size, at, unheld) values (?1, ?2, ?3, ?4, ?4)
               on conflict (name) do update set unheld = ?4 where unheld is not null`,
            [name, me, bytes.length, Date.now()],
          ),
        );
        ok = true;
      } finally {
        uploading.delete(name);
        finish(ok);
      }
      break;
    }
    return new Response(name, { status: 201, headers: { location: `/file/${name}` } });
  }

  /** A file, through a doc that holds it (`?doc=…`), as the store (or its copy, `on`) says the doc: to them, or to
   * anyone. Not there, or not theirs, is the one answer; and whoever has no link (`me`, null) is told that alone. */
  async function give(req: BunRequest<"/file/:name">, me: Who | null, doc: string, on = s) {
    const { name } = req.params;
    const none = () => (me == null ? shut() : no(404, "there is no such file"));
    const said = (who: Who) => on.holds(who, doc, name);
    if (!NAME.test(name)) return none();
    const theirs = me != null && said(me);
    if (!theirs && (!allowPublic || !said(ANYONE))) return none();
    // called what the doc says to whom it is let out: a member's own words, or anyone's. Asked before the store is, as
    // a copy may be closed while it answers
    const called = on.called(theirs ? me : ANYONE, doc, name);
    const key = raw(name);
    const kept = await openKept(store, key);
    if (!kept) return none();
    const type = Bun.file(key).type;
    const disp = disposition(SHOWN.test(type) ? "inline" : "attachment", called, key);
    // Include custom Content-Disposition in the public ETag so a doc rename invalidates stale cached filenames (review 057)
    const etag = disp === "inline" || disp === "attachment" ? `"${key}"` : `"${key}-${Bun.hash(disp).toString(16)}"`;
    // One said to `anyone` revalidates with ETag + no-cache so revoked public files stop serving immediately while
    // unchanged ones answer 304 without resending bytes (todo 278, review 057)
    if (!theirs && ifNoneMatch(req.headers.get("if-none-match"), etag))
      return new Response(null, {
        status: 304,
        headers: { "cache-control": "no-cache", etag, "content-disposition": disp },
      });
    const headers: Record<string, string> = {
      "content-type": type,
      // its name is its content: it never changes, so the browser that has it needn't ask again. One said to
      // anyone revalidates on each open via ETag
      "cache-control": theirs ? "private, max-age=31536000, immutable" : "no-cache",
      ...(!theirs ? { etag } : {}),
      // whatever it is, it is never this site's own page: it runs nothing, and is what its name says
      "content-security-policy": "sandbox; default-src 'none'",
      "x-content-type-options": "nosniff",
      // and where it was asked from is nobody else's to learn: its address may say a link, or a pass
      "referrer-policy": "no-referrer",
      "content-disposition": disp,
    };
    return new Response(req.method === "HEAD" ? null : kept.stream(), { headers });
  }

  return {
    /** `/file/:name`: PUT keeps a file and answers its name; GET/HEAD, with `?doc=…`, gives one that doc
     * holds, to them or to anyone. Who asks is the browser's link, the page's own carried one (`?link=…`), or a
     * pass (`?pass=…`). */
    async "/file/:name"(req: BunRequest<"/file/:name">) {
      if (s.unavailable()) return unavailableResponse();
      try {
        const at = new URL(req.url).searchParams;
        // who asks: a pass (an agent's, or a frame's trying an assembly, for a while), or the browser's link, or
        // the page's own
        const given = at.get("pass");
        const raw = given == null ? undefined : heldPass(s, given);
        const held = raw && (raw.scope === "file" || raw.scope === "try") ? raw : undefined;
        const me = given == null ? s.whoOf(req, guest ?? s.guest()) : (held?.who ?? null);
        // a pass that opens nothing is no pass: what is said to anyone is asked of the store, not of the pass's copy
        if (req.method === "GET" || req.method === "HEAD")
          return await give(req, me, at.get("doc") ?? "", me == null ? s : held?.copy);
        if (me == null) return shut();
        if (req.method === "PUT")
          return held?.copy ? no(403, "a file isn't kept while an assembly is tried") : await keep(req, me);
        return new Response("a file is GET, HEAD or PUT", { status: 405, headers: { allow: "GET, HEAD, PUT" } });
      } catch (e) {
        return orUnavailable(e);
      }
    },
  };
}
