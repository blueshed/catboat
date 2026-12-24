// catboat: a doc is a view of its own, `doc_<first word> (who, doc, kind, key, fields)`, all joined as `docs`;
// and a link is a row of `link (token, who, agent)`: a person's or guest's (agent 0), or an agent's (agent 1).
// Its token is the link as it's kept: as it is, or encrypted where a secret is said (`encrypt`, in SQL too).
// Read is select. Write is insert, update or delete on the doc's view. Who hears is told its delta.
import { Database } from "bun:sqlite";

import type { BunRequest, HTMLBundle, Server, ServerWebSocket } from "bun";

import { attrs, element, type Fields, split } from "./attrs.ts";
import {
  amended,
  delta,
  hash,
  hashed,
  hasRef,
  keep,
  type Kept,
  misreads,
  pair,
  rev,
  type Said,
  type Says,
  type Thing,
  tops,
} from "./delta.ts";
import { seals } from "./seal.ts";
import { FencedError, isStoreGone } from "./snapshot.ts";
import {
  ANYONE,
  type Around,
  asyncHooks,
  both,
  type DocStore,
  type DocViewPart,
  first,
  isLocalDocStore,
  isSqliteDocStore,
  listIn,
  localHooks,
  No,
  type PatchOp,
  type Recorded,
  refusal,
  RevokedError,
  snapshotHooks,
  sqliteDocStore,
  Unchanged,
  validateWrite,
  viewIn,
  viewOf,
  type Who,
  whoIn,
  type Write,
} from "./store.ts";
import { type Invalidation, type Touched, touched } from "./touched.ts";

export { ANYONE, type Around, both, No, type PatchOp, type Recorded, Unchanged, viewOf, type Who, type Write };
/** What says whose a browser's session is, in place of a person's link. A session is asked at every message and before
 * each publish, so `who` answers from what is kept here and never waits; where someone signs in, which waits on
 * others, is `routes`. */
export type Provider = {
  /** The cookie a session is in, by a name of its own. It is no link, and is never taken from an address. */
  cookie: string;
  /** Whose a session is now, or null to refuse it. Asked with the value as the browser sends it. */
  who(session: string): Who | null;
  /** Async session lookup on async `DocStore` backends (`tx` reuses an open transaction so writes never nest pool checkouts). */
  whoAsync?(session: string, tx?: unknown): Promise<Who | null>;
  /** A browser signs out: the session ends, and may wait to. Its pages are closed by catboat whatever this does;
   * without it, the session still opens what it did for whoever holds its value. */
  out?(session: string): void | Promise<void>;
  /** Update a session's last-used timestamp on page loads and kept writes (never live updates or reconnects, todo 212). */
  touch?(session: string): void | Promise<void>;
  /** Let the provider trigger `s.changed()` when auth tables change outside a doc write (todo 213). */
  attach?(onChanged: () => void): void;
  /** Where someone signs in: added to `routes`. One may answer `/in/:link`, which opens nothing without it; none
   * replaces `/out` or `/live`. Spread after the app's own, as `s.routes` is, one at `/` is taken in place of the
   * app's page. */
  routes?: Record<string, (req: BunRequest) => Response | Promise<Response>>;
};
/** A page's socket. `next`, on Postgres, is the link the page's own write gave it, taken once the one before opens nothing. */
export type Socket = ServerWebSocket<{
  link: string;
  who: Who;
  docs: string[];
  no?: string;
  guest?: boolean;
  next?: string;
}>;
export type CatboatOptions = {
  /** Allow guest `?link=` pages, sockets, and files (defaults to `GUEST_LINKS` env var, on unless `"0"`/`"false"`). */
  guestLinks?: boolean;
  /** Allow serving files held by `who = 'anyone'` docs without auth (defaults to `PUBLIC_FILES`, on unless `"0"`/`"false"`). */
  publicFiles?: boolean;
  /** External readiness gate (e.g. draining during graceful shutdown); returns `503` and closes sockets with `1001`. */
  unavailable?: () => boolean;
};
/** A thing told to whoever has its doc open (`delta`). */
type Told = Said & { who: Who; doc: string };
/** A thing as a part of a doc's view says it (`ask`): its fields as JSON text. */
type Row = { kind: string; key: string | number; fields: string | null; sort?: unknown };
/** What is kept of one part of an open doc: its text, hashed; each thing in it by name (`pair`), hashed (`hash`), in
 * the order it says them; and their sum. */
type Had = { text: bigint; kept: Map<string, Known>; sum: bigint; places?: Map<string, unknown> };
/** What is kept of a thing: its hash, and what it says, field by field (`hashed`), once a doc that says it is open. */
type Known = { hash: bigint; says: Says | undefined };
/** A part as it was asked: what is kept of it, and its things, read once from its text however many have it. */
type Got = { part: Had; things: Map<string, [Known, Row]>; rows: Row[]; known?: true };
type Shell = HTMLBundle | ((req: BunRequest) => Response | Promise<Response>);

export type Catboat = ReturnType<typeof catboat>;

/** A part that hears a page's messages (`hear`): each, read, and whose page it is, before catboat does anything
 * with it; answering true, it was the part's own, and catboat does no more. It hears a page go too. */
export type Hearer = {
  message: (ws: Socket, m: Record<string, unknown>, me: Who) => boolean | Promise<boolean>;
  close: (ws: Socket) => void;
};

/** How many docs one page may have open: each is asked again after a write to a table it reads. */
export const OPEN = 64;

/** Whether a request is from this site's own pages: it says no origin, or this one. An origin that is no
 * address ("null": a sandboxed frame, a file) is not here either. */
export const here = (req: Request) => {
  const origin = req.headers.get("origin");
  return origin == null || (URL.canParse(origin) && new URL(origin).host === req.headers.get("host"));
};

/** Whether a request was made over https: itself, or, behind a proxy that ends TLS, as the proxy says. A header
 * can't say a request made over https wasn't. */
export const secure = (req: Request) =>
  new URL(req.url).protocol === "https:" || /^https\b/i.test(req.headers.get("x-forwarded-proto") ?? "");

/** The link a request comes with: a guest page's own in its address (`?link=…`) first, then the browser's
 * cookie. A page that isn't a guest page has the cookie alone. */
const linkOf = (req: BunRequest, guest: boolean) =>
  (guest ? new URL(req.url).searchParams.get("link") : null) ?? req.cookies.get("link");

const envFlag = (name: string) => {
  const v = process.env[name]?.trim().toLowerCase();
  return v !== "0" && v !== "false";
};

/** Shared `503` response served while draining, booting, or fenced (`Retry-After: 1`). */
export const unavailableResponse = () =>
  new Response("Service temporarily unavailable.", { status: 503, headers: { "retry-after": "1" } });

/** Return `503` on `FencedError`, otherwise re-throw unchanged. */
export const orUnavailable = (e: unknown): Response => {
  if (e instanceof FencedError) return unavailableResponse();
  throw e;
};

/** Refuse starting an account-mode (`AUTH`) store in link mode before `members()` can mutate links or sessions. */
export function refuseLinkModeOnAccountStore(db: Database, hasProvider: boolean) {
  if (hasProvider) return;
  if (
    db.query(`select 1 from sqlite_master where type = 'table' and name = 'catboat_auth'`).get() &&
    db.query(`select 1 from catboat_auth where mode = 'accounts'`).get()
  )
    throw new Error("This store uses accounts (AUTH): refusing to start in link mode");
}

/** `secret`, if one is said, is what links are sealed with: long, unguessable, and kept where the store isn't.
 * With none, a link is kept as it is. It is said once for a store: after `members(db, sql, { secret })`,
 * `catboat(db)` has the same. A provider takes the place of the `link` view for people alone. When `relay` is
 * supplied, it replaces `server.publish` for every published change (used by Preview copies). */
export function catboat(
  source: Database | DocStore,
  secret?: string,
  provider?: Provider,
  relay?: (change: Told) => void,
  options: CatboatOptions = {},
) {
  const allowGuests = options.guestLinks ?? envFlag("GUEST_LINKS");
  const allowPublicFiles = options.publicFiles ?? envFlag("PUBLIC_FILES");
  const store: DocStore = source instanceof Database ? sqliteDocStore(source, { secret }) : source;
  const hooks = isLocalDocStore(store) ? localHooks(store) : undefined;
  const snapHooks = snapshotHooks(store);
  const pg = asyncHooks(store);
  if (!hooks && !snapHooks && !pg)
    throw new Error("catboat() takes a store made by sqliteDocStore(), snapshotDocStore(), or openPostgresDocStore()");
  const sqliteStore = isSqliteDocStore(store) ? store : undefined;
  const db = () => {
    if (!sqliteStore) throw new Error("this DocStore has no SQLite Database handle");
    return sqliteStore.db;
  };
  const isUnavailable = () => (options.unavailable?.() ?? false) || (sqliteStore?.fenced ?? false);
  const FENCED = [1001, "Store lease lost: reconnect."] as const;
  const toInv = (tables: string[]): Invalidation => ({
    whole: tables.includes("*"),
    blind: false,
    tables: tables.includes("*") ? [] : tables,
  });
  // a cookie no browser keeps would sign nobody in, unseen: Bun's own cookie says so at the start
  if (provider) {
    new Bun.Cookie(provider.cookie, "");
    provider.attach?.(() => {
      if (pg) queueTell({ whole: true, blind: false, tables: [] });
      else stored(() => tell());
    });
  } else if (pg) {
    if (pg.hasAccountMode) throw new Error("This store uses accounts (AUTH): refusing to start in link mode");
    if (!pg.hasValidLink) throw new Error(`"link" does not have the columns catboat expects (token, who, agent)`);
  } else {
    refuseLinkModeOnAccountStore(db(), false);
    const cols = new Set(
      db()
        .query<{ name: string }, []>(`select name from pragma_table_info('link')`)
        .all()
        .map((c) => c.name.toLowerCase()),
    );
    if (["token", "who", "agent"].some((c) => !cols.has(c)))
      throw new Error(`"link" does not have the columns catboat expects (token, who, agent)`);
  }
  const seal = (link: string | null) => (pg ? pg.seal(link) : seals(db(), secret).seal(link));
  const unseal = (kept: string | null) => (pg ? pg.unseal(kept) : seals(db(), secret).unseal(kept));
  const hasTable = (name: string) =>
    db().query(`select 1 from sqlite_master where type in ('table', 'view') and name = ?`).get(name) != null;
  /** Resolve a guest link under a provider, refusing member, numeric-coercible, agent, and `catboat_link` tokens. */
  const guestWhose = (kept: string): Who | null => {
    if (!allowGuests || !kept || !hasTable("link")) return null;
    const me = whoIn(db(), kept, false);
    if (typeof me !== "string") return null;
    const trimmed = me.trim();
    if (!trimmed || Number.isFinite(Number(trimmed)) || /^agent\//i.test(trimmed)) return null;
    if (hasTable("catboat_link") && db().query(`select 1 from catboat_link where token = ?`).get(kept)) return null;
    if (hasTable("asks") && db().query(`select 1 from asks where who = ?`).get(me)) return null;
    return me;
  };
  /** Whether any page registered via `s.page(..., { guest: true })` accepts `?link=…` in its address (todo 267). */
  let hasGuest = false;
  // who has a live page open right now: `members.sql` creates `catboat_present`, and catboat clears it at start
  // (or inside `snapshotApp`'s startup commit) and updates it on first socket open and last close
  const presence = pg ? pg.presence : hasTable("catboat_present");
  if (presence && hooks) db().run(`delete from catboat_present`);
  // each doc someone has open (by how many pages), and its rev, live in memory (`opened`)
  const askingReady = new WeakSet<Database>();
  const ensureAsking = (cur: Database) => {
    if (askingReady.has(cur)) return;
    cur.run(`create temp table if not exists catboat_asking (who, doc, primary key (who, doc)) without rowid`);
    askingReady.add(cur);
  };
  if (hooks) ensureAsking(db());
  // the view a doc is said by, if it is one: its name is checked before it is put in SQL, and no other
  // doc's view is worked out to read it (`docs` would work out every one: Northwind's members, 12 times
  // slower so; review 016)
  const viewFor = (doc: string) => viewIn(db(), doc);
  /** Since it was last asked, whether a part of a doc's view could have changed: shared with `LocalDocStore`. */
  const since = hooks ? (store as typeof store & { touched: Touched }).touched : undefined;
  const trackers = new WeakMap<Database, Touched>();
  const tracker = () => {
    if (since) return since;
    const cur = db();
    return trackers.get(cur) ?? trackers.set(cur, touched(cur, false)).get(cur)!;
  };
  /** A doc's view's parts (`touched`): none, if it is no doc's view. */
  const partsOf = (view: string) => (/^doc_[a-z][a-z0-9_]*$/.test(view) ? tracker().parts(view) : []);
  /** One open doc of one person, and what is kept of what they were told of it: each part of its view (`Had`), its
   * rev, refcount (`n`, kept in memory for snapshot handle swaps), and nested `Kept`. */
  type Open = { who: Who; doc: string; view: string; parts: Had[]; rev: string; kept?: Kept; gen: number; n: number };
  const opened = new Map<string, Open>();
  const at = (who: Who, doc: string) => pair(String(who), doc);
  /** A doc's rev, from what is kept of its parts. */
  const revOf = (parts: Had[]) => rev(parts.reduce((sum, p) => sum + p.sum, 0n));
  /** How many docs of one view are open before they may be asked together: asked one at a time, each names its who
   * and doc, which the view can search by, so a few are quicker so. */
  const TOGETHER = 3;
  /** The ways many docs of a view are asked together: joined to `asking`; or so and by who first, which SQLite may
   * use to read each one's alone. Neither is the quicker for every view (`bun tests/bench/run.ts`, 1,000 people: a
   * chat room, 67 ms joined, 303 by who; 30 lists of 1,000 each, 80 joined, 22 by who). */
  // a who is put in `asking` both ways (`both`): each matches a view's who of its own type alone, or a view whose who
  // is a number would find each of its rows twice (review 025)
  const ON = `a.who = d.who and typeof(a.who) = typeof(d.who) and a.doc = d.doc`;
  const WAYS = {
    joined: `join catboat_asking a on ${ON} group by d.who, d.doc`,
    "by who": `join catboat_asking a on ${ON} where d.who in (select who from catboat_asking) group by d.who, d.doc`,
  };
  type Way = "alone" | keyof typeof WAYS;
  /** What asking some parts of a view has cost a doc, in ms, each way (by the view and the parts: a part may cost far
   * more than another); each the last times', weighted to the latest. The writer's own doc is asked alone, so what
   * that costs is known after a write; each way together is tried once, and then the quickest is taken. Which is
   * quicker is the view's: one list shared by a thousand people is worked out once together (19 ms where alone it
   * was 42 s), where a list each of a thousand items, a hundred open, is quicker alone (37 ms, 69 together). Kept by
   * the view's parts as they are now: a view remade, or a table given an index, is worked out again (review 025). */
  const costs = new WeakMap<object, Map<string, Partial<Record<Way, number>>>>();
  const costed = (parts: object) => costs.get(parts) ?? costs.set(parts, new Map()).get(parts)!;
  function spent(parts: object, asked: string, how: Way, since: number, docs: number) {
    const by = costed(parts);
    const cost = by.get(asked) ?? by.set(asked, {}).get(asked)!;
    const now = (performance.now() - since) / docs;
    cost[how] = cost[how] == null ? now : (cost[how] * 2 + now) / 3;
  }
  /** Some parts of a view, asked for some open docs: each part of each doc as one text (`got`), by who and doc (`at`)
   * and the part's place. Each doc alone, as its view orders it; or, many, in one asking for everyone, the view worked
   * out once for them all (Northwind, two hundred orders open: 99 ms one by one, 2.5 ms so), the way that has been
   * seen to cost a doc least (`costs`). A doc with nothing in a part may have no text for it. */
  function ask(view: string, which: number[], docs: { who: Who; doc: string }[]) {
    const parts = partsOf(view);
    const by = new Map<string, Map<number, string>>();
    // a view with no part to ask (taken away, or remade smaller) is asked nothing (review 025)
    if (!which.length) return by;
    type Asked = { part: number; who: Who; doc: string; things: string };
    // each asking names its view, for whoever reads what is asked; a thing's fields are said as their text
    const one = (i: number, which: string) =>
      `${i === first ? `/* ${view} */ ` : ""}select ${i} part, d.who, d.doc,
        json_group_array(json_array(d.kind, d.key, json_quote('' || json(d.fields))${parts[i]!.sort ? ", d.sort" : ""}))
        things from (${parts[i]!.sql}) d ${which}`;
    const first = which[0];
    const asked = which.join(",");
    const cost = costed(parts).get(asked) ?? {};
    const tried = (Object.keys(WAYS) as Way[]).find((w) => cost[w] == null);
    const how: Way =
      docs.length < TOGETHER
        ? "alone"
        : (tried ?? (Object.keys(cost) as Way[]).reduce((a, b) => (cost[b]! < cost[a]! ? b : a)));
    const since = performance.now();
    const cur = db();
    if (how === "alone") {
      const q = cur.query<Asked, [Who, string, string]>(
        which.map((i) => one(i, `where d.who in (?1, ?2) and d.doc = ?3`)).join(" union all "),
      );
      for (const { who, doc } of docs)
        by.set(at(who, doc), new Map(q.all(...both(who), doc).map((r) => [r.part, r.things])));
    } else {
      ensureAsking(cur);
      cur.run(`delete from catboat_asking`);
      const put = cur.query(`insert or ignore into catboat_asking values (?, ?)`);
      for (const { who, doc } of docs) for (const w of both(who)) put.run(w, doc);
      for (const r of cur.query<Asked, []>(which.map((i) => one(i, WAYS[how])).join(" union all ")).all()) {
        const doc = at(r.who, r.doc);
        (by.get(doc) ?? by.set(doc, new Map()).get(doc)!).set(r.part, r.things);
      }
    }
    spent(parts, asked, how, since, docs.length);
    return by;
  }
  /** A part's text, read: once, however many docs say it (`seen`, by its hash). Said twice, a thing's first is it. */
  function got(text: string, seen: Map<bigint, Got>, h = BigInt(Bun.hash(text))) {
    const was = seen.get(h);
    if (was) return was;
    const things = new Map<string, [Known, Row]>();
    const rows: Row[] = [];
    let sum = 0n;
    let places: Map<string, unknown> | undefined;
    for (const said of JSON.parse(text) as [string, string | number, string | null, unknown?][]) {
      const [kind, key, fields] = said;
      const row: Row = said.length > 3 ? { kind, key, fields, sort: said[3] } : { kind, key, fields };
      rows.push(row);
      const n = pair(kind, key);
      if (things.has(n)) continue;
      const k = hash(n, fields, row.sort);
      things.set(n, [{ hash: k, says: undefined }, row]);
      sum += k;
      if (said.length > 3) (places ??= new Map()).set(n, row.sort);
    }
    const kept = new Map([...things].map(([n, [k]]) => [n, k]));
    const g = { part: { text: h, kept, sum, ...(places && { places }) }, things, rows };
    seen.set(h, g);
    return g;
  }
  /** What each thing of a part says is kept, for what is told of it next: as it was (`was`), where it reads the same. Only
   * asked of a doc where nothing holds another, so each field is its thing's own. */
  function remember(g: Got, was?: Had) {
    if (g.known) return;
    g.known = true;
    for (const [n, [k, { fields: text }]] of g.things) {
      const w = was?.kept.get(n);
      const fields = w?.hash === k.hash || text == null ? null : (JSON.parse(text) as Fields);
      k.says = w?.hash === k.hash ? w.says : hashed(fields, fields);
    }
  }
  /** Build one whole doc from part JSON texts (shared by sync SQLite and async backends). */
  function buildWhole(n: number, isSorted: boolean, texts: Map<number, string> | undefined, seen: Map<bigint, Got>) {
    const gots = Array.from({ length: n }, (_, i) => got(texts?.get(i) ?? "[]", seen));
    // where the view says each thing's place, the doc is in that order
    const rows = gots.flatMap((g) => g.rows);
    if (isSorted) rows.sort((a, b) => first(a.sort, b.sort));
    const things = `[${rows.map((r) => `{"kind":${JSON.stringify(r.kind)},"key":${JSON.stringify(r.key)},"fields":${r.fields ?? "null"}}`).join(",")}]`;
    const parts = gots.map((g) => g.part);
    const mayHold = rows.some((r) => hasRef(r.fields));
    return { gots, parts, things, rev: revOf(parts), mayHold };
  }
  /** One person's one doc, whole, as its view orders it (asked so, the view reads only what is theirs; or as `texts`
   * says it): each part, its text as `delta` reads it, and its rev. */
  function whole(who: Who, doc: string, texts?: Map<number, string>, seen = new Map<bigint, Got>()) {
    const view = viewOf(doc);
    const parts = partsOf(view);
    texts ??= parts.length ? ask(view, [...parts.keys()], [{ who, doc }]).get(at(who, doc)) : undefined;
    return buildWhole(parts.length, !!parts[0]?.sort, texts, seen);
  }
  const partCounts = new Map<string, number>();
  const partsAsync = async (view: string, tx?: unknown): Promise<DocViewPart[]> => {
    const parts = /^doc_[a-z][a-z0-9_]*$/.test(view) ? await pg!.partsOf(view, tx) : [];
    partCounts.set(view, parts.length);
    return parts;
  };
  async function wholeAsync(
    who: Who,
    doc: string,
    texts?: Map<number, string>,
    seen = new Map<bigint, Got>(),
    tx?: unknown,
  ) {
    const view = viewOf(doc);
    const parts = await partsAsync(view, tx);
    texts ??= parts.length ? (await pg!.ask(view, [...parts.keys()], [{ who, doc }], tx)).get(at(who, doc)) : undefined;
    return buildWhole(parts.length, !!parts[0]?.sort, texts, seen);
  }
  // a thing, and what it holds inside it (`attrs`); a kind that isn't an element's makes none
  const tag = ({ kind, key, fields }: Thing): string => {
    if (!element(kind)) return "";
    const { own, inside } = split(fields);
    const attributes = attrs(key, own).map(([k, v]) => ` ${k}="${Bun.escapeHTML(v)}"`);
    return `<${kind}${attributes.join("")}>${inside.map(tag).join("")}</${kind}>`;
  };
  let server: Server<Socket["data"]> | undefined;
  /** Every page's socket that is open. */
  const pages = new Set<Socket>();
  const hasPage = (w: Who) => {
    const key = String(w);
    for (const ws of pages) if (String(ws.data.who) === key) return true;
    return false;
  };
  const hasSignIn = !!provider?.routes?.["/sign-in"];
  const SHUT = [
    4401,
    hasSignIn ? "Sign in to come in." : provider ? "Your session ended." : "That link opens nothing.",
  ] as const;
  /** A page left open from before what is told of a thing was some of its fields: it would take them for all. */
  const BEFORE = [4401, "This page is from before an update: load it again."] as const;
  /** A page closed because the store couldn't be asked just then, who it is or what it wants: it comes back, as from any
   * socket lost. */
  const UNCHECKED = [1011, "The store couldn't be asked: come back."] as const;
  /** What is logged when a provider throws: never its own words, which could hold a session. */
  const FAILED = "the browser sign-in provider failed";
  /** What hears a page's messages before catboat does (`hear`). */
  const hearers: Hearer[] = [];
  let ownWrite = false;

  /** Who the browser or agent is, given the value as kept (sealed), or null. Never `ANYONE`. */
  const whose = (kept: string, agent = false) => {
    if (provider && !agent) {
      const session = unseal(kept);
      if (!session) return null;
      let me: Who | null;
      try {
        me = provider.who(session);
      } catch (e) {
        if (e instanceof FencedError) throw e;
        // The write may already be kept. Refuse this session alone. The error could contain the session.
        console.error(FAILED);
        return null;
      }
      return me === ANYONE ? null : me;
    }
    const cur = db();
    const me = whoIn(cur, kept, agent);
    if (me != null && !agent && !allowGuests && hasTable("member_links")) {
      const ok = cur
        .query(`select 1 from member_links where token = ? and who in (?, ?) and (agent <> 0) = 0`)
        .get(kept, ...both(me));
      return ok ? me : null;
    }
    return me;
  };
  const whoseAsync = async (kept: string, agent = false, tx?: unknown): Promise<Who | null> => {
    if (!pg) return whose(kept, agent);
    if (provider && !agent) {
      const session = unseal(kept);
      if (!session) return null;
      try {
        const me = provider.whoAsync ? await provider.whoAsync(session, tx) : provider.who(session);
        return me === ANYONE ? null : me;
      } catch {
        console.error(FAILED);
        return null;
      }
    }
    return pg.who(kept, agent, allowGuests, tx);
  };

  /** Whose link this is, or null: a person's own opens a page, one made for an agent opens the door. */
  const who = (link: string | null | undefined, agent = false) => whose(seal(link ?? "")!, agent);
  const whoAsync = (link: string | null | undefined, agent = false, tx?: unknown) =>
    whoseAsync(seal(link ?? "")!, agent, tx);

  /** Resolve a request's identity, allowing guest `?link=` alongside a provider when enabled (todo 209). */
  const resolve = (req: BunRequest, guest: boolean) => {
    if (provider) {
      if (guest && allowGuests) {
        const link = new URL(req.url).searchParams.get("link");
        if (link) {
          const kept = seal(link)!;
          const me = guestWhose(kept);
          if (me != null) return { me, token: link, kept, isGuest: true };
        }
      }
      const token = req.cookies.get(provider.cookie) ?? "";
      const kept = seal(token)!;
      return { me: whose(kept), token, kept, isGuest: false };
    }
    const token = linkOf(req, guest && allowGuests) ?? "";
    const kept = seal(token)!;
    return { me: whose(kept), token, kept, isGuest: false };
  };
  const resolveAsync = async (req: BunRequest, guest: boolean) => {
    if (!pg) return resolve(req, guest);
    if (provider) {
      if (guest && allowGuests) {
        const link = new URL(req.url).searchParams.get("link");
        if (link) {
          const kept = seal(link)!;
          const me = await pg.guestWhose(kept);
          if (me != null) return { me, token: link, kept, isGuest: true };
        }
      }
      const token = req.cookies.get(provider.cookie) ?? "";
      const kept = seal(token)!;
      return { me: await whoseAsync(kept), token, kept, isGuest: false };
    }
    const token = linkOf(req, guest && allowGuests) ?? "";
    const kept = seal(token)!;
    return { me: await whoseAsync(kept), token, kept, isGuest: false };
  };

  /** A session can only keep the page it opened for the same person. */
  const current = (ws: Socket) => {
    const me = ws.data.guest ? guestWhose(ws.data.link) : whose(ws.data.link);
    return provider && me !== ws.data.who ? null : me;
  };
  const currentAsync = async (ws: Socket, tx?: unknown) => {
    if (!pg) return current(ws);
    const me = ws.data.guest ? await pg.guestWhose(ws.data.link, tx) : await whoseAsync(ws.data.link, false, tx);
    return provider && String(me) !== String(ws.data.who) ? null : me;
  };

  /** Only a page let in by link can follow a replacement link. */
  const own = (w: Who) =>
    provider
      ? null
      : db()
          .query<{ token: string }, [Who, Who]>(`select token from link where who in (?, ?) and agent = 0`)
          .get(...both(w));

  /** Each thing's place in a doc, then and now, where its view says them. */
  const placesOf = (parts: Had[]) => new Map(parts.flatMap((p) => [...(p.places ?? [])]));
  const places = (isSorted: boolean, then: Had[], now: Had[]) =>
    isSorted ? ([placesOf(then), placesOf(now)] as const) : undefined;
  /** A doc's things by name, in its order: as its parts say them, or, where its view says each thing's place, by
   * that (each part's order kept among things in one place). */
  const placed = (isSorted: boolean, parts: Had[]) => {
    const names = parts.flatMap((p) => [...p.kept.keys()]);
    if (!isSorted) return names;
    const there = placesOf(parts);
    return names.sort((a, b) => first(there.get(a), there.get(b)));
  };

  /** What is told of a doc where nothing holds another, by each thing's hash: what it held (`was`) and holds now, in
   * the parts asked again. Gone first, then changed or new in the doc's order (`order`, its names now). One new goes
   * after the thing shown before it (none: first), or last, as the page puts it; and, where the view says each thing's
   * place, one whose place changed (`places`, then and now) is moved so, after the thing before it. */
  function plain(
    was: Map<string, Known>,
    now: Map<string, [Known, Row]>,
    order: () => string[],
    places?: readonly [Map<string, unknown>, Map<string, unknown>],
  ) {
    const told: Said[] = [];
    for (const n of was.keys())
      if (!now.has(n)) {
        const [kind, key] = JSON.parse(n) as [string, string | number];
        told.push({ kind, key, fields: null });
      }
    let shown: Map<string, string | null> | undefined;
    const before = (n: string) => {
      if (!shown) {
        const names = order().filter((m) => element((JSON.parse(m) as [string])[0]));
        shown = new Map(names.map((m, i) => [m, i ? names[i - 1]! : null]));
        shown.set("", names.at(-1) ?? "");
      }
      const b = shown.get(n)!;
      return b == null ? null : (JSON.parse(b) as [string, string | number]);
    };
    // in the doc's order, so each is put after one already where it stands
    for (const n of places ? order().filter((m) => now.has(m)) : now.keys()) {
      const [k, { kind, key, fields }] = now.get(n)!;
      if (was.get(n)?.hash === k.hash) continue;
      const t = amended(
        { kind, key, fields: fields == null ? null : (JSON.parse(fields) as Fields) },
        was.get(n)?.says,
        k.says,
      );
      if (!element(kind)) {
        // a kind not drawn has no place among those shown
      } else if (!was.has(n)) {
        const b = before(n);
        if (shown!.get("") !== n) t.after = b;
      } else if (places && places[0].get(n) !== places[1].get(n)) t.after = before(n);
      told.push(t);
    }
    return told;
  }

  /** What changed in what anyone has open: the parts of a view that read a table written are asked again, once for
   * all its open docs, and in a part that doesn't read as it did, each thing is told where its hash isn't as it was. */
  /** How many times what changed has been asked: a doc asked before it, and not since, may be told stale. Each part
   * of a view is stamped with the gen it was last written at (`stamps`), and each open doc keeps the gen it was last
   * asked at: one asked before a stamp of its view's is behind. */
  let gen = 0;
  const stamps = new Map<string, number[]>();
  // and one whose view has been remade with more parts or fewer, or none (review 025)
  const behind = (o: Open) =>
    (stamps.get(o.view) ?? []).some((g) => g > o.gen) ||
    o.parts.length !== (pg ? (partCounts.get(o.view) ?? o.parts.length) : partsOf(o.view).length);
  /** How many docs, past the writer's own, are told before a write is answered; more behind than that are told after,
   * a view at a time (`drain`), and a doc behind on many writes is asked once. */
  const AT_ONCE = 32;
  const TURN = 10;
  /** Each doc a page was filled with (`page`), by whose and which, kept until its socket opens it, so it is asked
   * once, not twice (todo 158): good while nothing has been asked or written since (`gen`, `still`), and for a minute at most. */
  const filled = new Map<string, { gen: number; t: number; now: ReturnType<typeof whole> }>();
  /** What has been written since it was last asked: each part of an open view that could read otherwise is stamped
   * with a new gen. When `inv` is supplied (from `store`'s `since.takeDetail()` / `watchDetail()`), use it directly. */
  function mark(inv?: Invalidation) {
    const could = inv
      ? (view: string, i: number) => {
          const p = partsOf(view)[i];
          return (
            !!p &&
            (inv.whole || (inv.clock && p.clock) || p.reads == null || [...p.reads].some((t) => inv.tables.includes(t)))
          );
        }
      : since
        ? since()
        : () => true;
    gen++;
    for (const view of new Set(Array.from(opened.values(), (o) => o.view))) {
      const stamp = stamps.get(view) ?? stamps.set(view, []).get(view)!;
      const parts = partsOf(view);
      // a view remade with fewer parts keeps no stamp for a part it no longer has
      stamp.length = Math.min(stamp.length, parts.length);
      for (const i of parts.keys()) if (could(view, i)) stamp[i] = gen;
    }
  }
  /** What changed after a write (or another's, or the clock's): the writer's own open docs asked and told first; then,
   * if few others are behind, they too, else they follow (`drain`). */
  function changed(writer?: Who, inv?: Invalidation) {
    mark(inv);
    const all = [...opened.values()].filter(behind);
    const mine = all.filter((o) => writer != null && String(o.who) === String(writer));
    const others = all.filter((o) => !mine.includes(o));
    const told = deliver(mine);
    if (others.length > AT_ONCE) drain();
    else told.push(...deliver(others));
    return told;
  }
  let draining = false;
  /** Whether what changed couldn't all be told: the next tick asks again, a second later, so what fails and goes on
   * failing isn't asked at every turn (review 050, findings 2 and 3). */
  let owed = false;
  /** Whether the store is still there for what is asked after a write, or later (a timer's): not once it has been
   * closed with docs still open (a server stopped), when nothing more is asked of it. Anything else that fails is
   * logged and owed, and what asked goes on: a timer's error is nobody's to catch, and would end the process, and a
   * write already kept is answered done (todo 244). */
  function stored(f: () => unknown) {
    try {
      f();
    } catch (e) {
      if (isStoreGone(e)) return false;
      console.error("what changed couldn't be told:", (e as Error).message);
      owed = true;
    }
    return true;
  }
  /** The gen at which each view's asking last failed: a turn at that gen leaves its docs behind, and doesn't ask it
   * again; anything written since (a gen newer) asks it, even in a turn already waiting (todo 244, review 050). */
  const failed = new Map<string, number>();
  /** Docs behind told a view at a time, after what else is waiting, until none is behind. The pages are checked once
   * a turn, before its views: nothing runs between them, so nobody could leave there (todo 206). */
  function drain() {
    if (draining) return;
    draining = true;
    setTimeout(() => {
      draining = false;
      // a view at a time, its docs asked once together (a view's asking costs much the same however many it is
      // asked for), for a few ms at most: then what else is waiting goes first
      const until = performance.now() + TURN;
      // which are behind is asked of the store too (a view's parts), so not once it is closed. Anyone gone changes
      // who's present, and docs that read it are behind too. A pass that fails is owed (`stored`)
      let late: Open[] | undefined;
      const behindNow = () => {
        if (checkPages()) mark();
        late = [...opened.values()].filter((o) => behind(o) && failed.get(o.view) !== gen);
      };
      if (!stored(behindNow) || !late) return;
      for (const docs of Map.groupBy(late, (o) => o.view).values()) {
        if (!stored(() => deliver(docs))) return;
        if (performance.now() > until) return drain();
      }
    });
  }
  /** What some open docs are now, and a way to put them back so (their gen, parts, rev and what is kept). How many pages
   * have each open isn't put back: one may have gone since. */
  const asNow = (docs: Open[]) => {
    const was = docs.map(({ gen, parts, rev, kept }) => ({ gen, parts, rev, kept }));
    return () => docs.forEach((o, i) => Object.assign(o, was[i]));
  };
  /** Some docs asked again, and what is told of them published. If that fails (the store doesn't keep what was
   * asked, or a publish throws), each is put back as it was, behind, and owed: what a page was told twice, it puts
   * where it stands (review 050, finding 2). */
  function deliver(late: Open[], asked = again) {
    const back = asNow(late);
    try {
      return publish(asked(late));
    } catch (e) {
      back();
      throw e;
    }
  }
  /** Some open docs that are behind, asked again: the parts of their views stamped since each was asked, once for all
   * of a view's docs, and in a part that doesn't read as it did, each thing told where its hash isn't as it was. */
  // what a gen's asking has read, kept for its next turn: each is known by its texts' hashes, so it is good
  // whatever was asked since, and is let go at the next gen
  let reading = { gen: -1, seen: new Map<bigint, Got>(), worked: new Map<string, Said[]>() };
  const readNow = () =>
    reading.gen === gen
      ? reading
      : (reading = { gen, seen: new Map<bigint, Got>(), worked: new Map<string, Said[]>() });
  const again = (late: Open[]) =>
    db().transaction(() => {
      const told: Told[] = [];
      readNow();
      for (const [view, docs] of Map.groupBy(late, (o) => o.view)) {
        // a view whose query fails (the app's: words read as JSON that aren't) is logged and left as it was, its docs
        // behind, not stamped as asked: the next asking tries it again, and the other views' docs are told (todo 244)
        const back = asNow(docs);
        const n = told.length;
        try {
          viewAgain(view, docs, told);
        } catch (e) {
          back();
          told.length = n;
          failed.set(view, gen);
          console.error(`${view} couldn't be asked:`, (e as Error).message);
        }
      }
      return told;
    })();
  /** Where an open doc is kept as it now reads, and what is told of that is gathered, its new rev on the last. */
  const emitTo = (told: Told[]) => (o: Open, news: Said[], parts: Had[]) => {
    o.parts = parts;
    const now = revOf(parts);
    if (now === o.rev) return;
    o.rev = now;
    news.forEach((t, n) => told.push({ who: o.who, doc: o.doc, ...t, ...(n === news.length - 1 && { rev: now }) }));
  };
  const applyDirty = (
    docs: Open[],
    partCount: number,
    isSorted: boolean,
    dirty: number[],
    asked: Map<string, Map<number, string>>,
    told: Told[],
  ) => {
    const { seen, worked } = reading;
    const emit = emitTo(told);
    const wholly: Open[] = [];
    for (const o of docs) {
      if (o.parts.length !== partCount) {
        wholly.push(o);
        continue;
      }
      const texts = asked.get(at(o.who, o.doc));
      const now = new Map<number, Got>();
      for (const i of dirty) {
        const text = texts?.get(i) ?? "[]";
        const h = BigInt(Bun.hash(text));
        if (h === o.parts[i]!.text) continue;
        now.set(i, got(text, seen, h));
      }
      const moved = [...now.keys()];
      if (!moved.length) continue;
      if (o.kept || moved.some((i) => now.get(i)!.rows.some((r) => hasRef(r.fields)))) {
        wholly.push(o);
        continue;
      }
      for (const [i, g] of now) remember(g, o.parts[i]);
      const next = o.parts.map((p, i) => now.get(i)?.part ?? p);
      const both = `${o.parts.map((p) => p.text).join(",")} ${next.map((p) => p.text).join(",")}`;
      if (!worked.has(both)) {
        const was = new Map(moved.flatMap((i) => [...o.parts[i]!.kept]));
        const is = new Map(moved.flatMap((i) => [...now.get(i)!.things]));
        worked.set(
          both,
          plain(was, is, () => placed(isSorted, next), places(isSorted, o.parts, next)),
        );
      }
      emit(o, worked.get(both)!, next);
    }
    return { wholly, emit };
  };
  /** What is told of an open doc read whole again, by what is kept of it, which is made what it is now. */
  const news = (o: Open, now: ReturnType<typeof whole>, isSorted: boolean): Said[] => {
    const top = tops(now.things, o.doc);
    if (o.kept || top.nested || now.mayHold) {
      const said = o.parts.flatMap((p) => [...p.kept]);
      const before = o.kept ?? {
        top: said.map(([n]) => n),
        is: Object.fromEntries(said.map(([n, k]) => [n, k.says])),
      };
      const p = places(isSorted, o.parts, now.parts);
      const [told, kept] = delta(before, now.things, now.rev, p && ((n) => p[0].get(n) !== p[1].get(n)), o.doc);
      o.kept = kept.top || now.mayHold ? kept : undefined;
      if (!o.kept) for (const g of now.gots) remember(g);
      return told;
    }
    now.gots.forEach((g, i) => remember(g, o.parts[i]));
    const is = new Map<string, [Known, Row]>();
    for (const g of now.gots) for (const [n, t] of g.things) if (!is.has(n)) is.set(n, t);
    const was = new Map(o.parts.flatMap((p) => [...p.kept]));
    return plain(was, is, () => placed(isSorted, now.parts), places(isSorted, o.parts, now.parts));
  };
  const applyWholly = (
    wholly: Open[],
    partCount: number,
    isSorted: boolean,
    all: Map<string, Map<number, string>>,
    emit: (o: Open, news: Said[], parts: Had[]) => void,
  ) => {
    const { seen } = reading;
    for (const o of wholly) {
      const now = buildWhole(partCount, isSorted, all.get(at(o.who, o.doc)) ?? new Map(), seen);
      emit(o, news(o, now, isSorted), now.parts);
    }
  };
  /** One view's docs, asked again inside `again`'s transaction so one that fails takes back what it kept of them. */
  const viewAgain = (view: string, docs: Open[], told: Told[]) => {
    const parts = partsOf(view);
    const stamp = stamps.get(view)!;
    const dirty = [...parts.keys()].filter((i) => docs.some((o) => (stamp[i] ?? 0) > o.gen));
    for (const o of docs) o.gen = gen;
    const asked = ask(view, dirty, docs);
    const isSorted = !!parts[0]?.sort;
    const { wholly, emit } = applyDirty(docs, parts.length, isSorted, dirty, asked, told);
    if (!wholly.length) return;
    applyWholly(wholly, parts.length, isSorted, ask(view, [...parts.keys()], wholly), emit);
  };
  const viewAgainAsync = async (view: string, docs: Open[], told: Told[], tx: unknown) => {
    const parts = await partsAsync(view, tx);
    const stamp = stamps.get(view) ?? [];
    const dirty = [...parts.keys()].filter((i) => docs.some((o) => (stamp[i] ?? 0) > o.gen));
    for (const o of docs) o.gen = gen;
    const asked = await pg!.ask(view, dirty, docs, tx);
    const isSorted = !!parts[0]?.sort;
    const { wholly, emit } = applyDirty(docs, parts.length, isSorted, dirty, asked, told);
    if (!wholly.length) return;
    applyWholly(wholly, parts.length, isSorted, await pg!.ask(view, [...parts.keys()], wholly, tx), emit);
  };
  const againAsync = (late: Open[]) =>
    pg!.snapshot(async (isolate) => {
      const told: Told[] = [];
      readNow();
      for (const [view, docs] of Map.groupBy(late, (o) => o.view)) {
        const back = asNow(docs);
        const n = told.length;
        try {
          await isolate((tx) => viewAgainAsync(view, docs, told, tx));
        } catch (e) {
          back();
          told.length = n;
          failed.set(view, gen);
          console.error(`${view} couldn't be asked:`, (e as Error).message);
        }
      }
      return told;
    });
  async function deliverAsync(late: Open[]) {
    if (!late.length) return [];
    const back = asNow(late);
    try {
      const told = await againAsync(late);
      // one closed as this was asked, and opened again, has been sent whole since: this is of what it was
      const still = new Set(
        late.map((o) => [at(o.who, o.doc), o] as const).flatMap(([k, o]) => (opened.get(k) === o ? k : [])),
      );
      return publish(told.filter((t) => still.has(at(t.who, t.doc))));
    } catch (e) {
      back();
      throw e;
    }
  }

  /** Whether a page's link opens nothing now. One whose check fails (the app's link view, as it might be) is closed
   * to come back, not refused, so it is told nothing its link may no longer open, and the other pages are checked
   * (review 050, finding 3): coming back, it opens its docs again, and is told them whole where they have changed. */
  const lapsed = (ws: Socket) => {
    try {
      return current(ws) == null;
    } catch (e) {
      if (e instanceof FencedError) {
        ws.close(...FENCED);
        return false;
      }
      console.error("a page couldn't be checked:", (e as Error).message);
      ws.close(...UNCHECKED);
      return false;
    }
  };
  // Closing a last page during the checks changes who's present. Finish the pass before checking the
  // survivors again: a link can depend on who's present (review 035, finding 4).
  let telling = false;
  let pending = false;
  /** Close pages that may hear no more. Only the page whose own write replaced its link follows the new one.
   * Answer whether anyone left during any pass. */
  function checkPages(by?: Socket) {
    let left = false;
    telling = true;
    try {
      do {
        pending = false;
        for (const ws of pages) {
          if (!lapsed(ws)) continue;
          const mine = ws === by && own(ws.data.who);
          if (mine) ws.data.link = mine.token;
          else ws.close(...SHUT);
        }
        if (pending) left = true;
      } while (pending);
    } finally {
      telling = pending = false;
    }
    return left;
  }
  /** Check the pages before working out what to publish. After a write, `changed` stamps the views once,
   * including any change to `present`. For docs behind, refresh the stamps if anyone left and let the
   * other docs that read `present` catch up too. Some of the chosen docs may themselves have closed. */
  function tell({ writer, by, late, inv }: { writer?: Who; by?: Socket; late?: Open[]; inv?: Invalidation } = {}) {
    if (isUnavailable()) return [];
    const left = checkPages(by);
    let merged = inv;
    if (inv && left && since) {
      const extra = since.takeDetail();
      merged = {
        whole: inv.whole || extra.whole,
        blind: inv.blind || extra.blind,
        tables: [...inv.tables, ...extra.tables],
      };
    }
    if (late && left) {
      mark();
      drain();
    }
    return late ? deliver(late.filter((o) => opened.get(at(o.who, o.doc)) === o)) : changed(writer, merged);
  }
  async function checkPagesAsync(inv?: Invalidation) {
    if (!pages.size) return;
    if (inv && !inv.whole && !(await pg!.authTouched(inv))) return;
    const active = [...pages];
    try {
      await pg!.read(async (tx) => {
        for (const ws of active) {
          if (!pages.has(ws)) continue;
          let ok: boolean;
          try {
            ok = (await currentAsync(ws, tx)) != null;
            // its own write may be kept and not told yet, where what changed elsewhere is being told
            if (!ok && ws.data.next) {
              ws.data.link = ws.data.next;
              ws.data.next = undefined;
              ok = (await currentAsync(ws, tx)) != null;
            }
          } catch (e) {
            console.error("a page couldn't be checked:", (e as Error).message);
            ws.close(...UNCHECKED);
            continue;
          }
          if (!ok) ws.close(...SHUT);
        }
      });
    } catch (e) {
      console.error("a page couldn't be checked:", (e as Error).message);
      for (const ws of active) if (pages.has(ws)) ws.close(...UNCHECKED);
    }
  }
  async function markAsync(inv: Invalidation) {
    if (inv.whole) pg!.invalidateParts();
    gen++;
    for (const view of new Set(Array.from(opened.values(), (o) => o.view))) {
      const stamp = stamps.get(view) ?? stamps.set(view, []).get(view)!;
      const parts = await partsAsync(view);
      stamp.length = Math.min(stamp.length, parts.length);
      for (const [i, p] of parts.entries())
        if (inv.whole || (inv.clock && p.clock) || p.reads == null || [...p.reads].some((t) => inv.tables.includes(t)))
          stamp[i] = gen;
    }
  }
  let tellTail: Promise<unknown> = Promise.resolve();
  /** How many turns are taken, or waited for. */
  let turns = 0;
  /** On an async store, what is told is worked out in turn: nothing else is asked or told of an open doc meanwhile. */
  function inTurn<T>(f: () => Promise<T>): Promise<T> {
    turns++;
    const next = tellTail.then(f).finally(() => turns--);
    tellTail = next.catch(() => {});
    return next;
  }
  let coalesced: Invalidation | undefined;
  /** What changed and couldn't be told, on an async store: the next tick tells it again, all of it, as which views it
   * leaves behind may not have been marked (todo 466). */
  let untold: Invalidation | undefined;
  let tellPending = false;
  function mergeInv(a: Invalidation, b: Invalidation): Invalidation {
    return {
      whole: a.whole || b.whole,
      blind: a.blind || b.blind,
      clock: a.clock || b.clock,
      tables: a.whole || b.whole ? [] : [...new Set([...a.tables, ...b.tables])],
    };
  }
  function tellAsync(opts: { writer?: Who; inv: Invalidation }): Promise<Told[]> {
    const run = async () => {
      if (isUnavailable()) return [];
      await checkPagesAsync(opts.inv);
      await markAsync(opts.inv);
      const all = [...opened.values()].filter((o) => behind(o) && failed.get(o.view) !== gen);
      const mine = all.filter((o) => opts.writer != null && String(o.who) === String(opts.writer));
      const others = all.filter((o) => !mine.includes(o));
      const told = await deliverAsync(mine);
      told.push(...(await deliverAsync(others)));
      return told;
    };
    const next = inTurn(run);
    next.catch((e: unknown) => {
      console.error("what changed couldn't be told:", (e as Error).message);
      untold = untold ? mergeInv(untold, opts.inv) : opts.inv;
    });
    return next;
  }
  function queueTell(inv: Invalidation) {
    coalesced = coalesced ? mergeInv(coalesced, inv) : inv;
    if (tellPending) return;
    tellPending = true;
    queueMicrotask(() => {
      const next = coalesced;
      coalesced = undefined;
      tellPending = false;
      if (next) void Promise.allSettled([tellAsync({ inv: next })]);
    });
  }
  const snapWatcher = (tables: string[]) => {
    stored(() => tell({ inv: toInv(tables) }));
  };
  const pgWatcher = (tables: string[]) => queueTell(toInv(tables));
  let unwatchPg: (() => void) | undefined;
  if (hooks)
    hooks.watchDetail((inv) => {
      if (!ownWrite) stored(() => tell({ inv }));
    });
  else if (pg) unwatchPg = pg.watch(pgWatcher, () => queueTell({ whole: true, blind: false, tables: [] }));
  else store.watch(snapWatcher);
  const closeAll = (code: number = FENCED[0], reason: string = FENCED[1]) => {
    for (const ws of [...pages]) ws.close(code, reason);
  };
  const stoppers: (() => void | Promise<void>)[] = [];
  /** What is told, sent to each page that has its doc open. */
  function publish(said: Told[]) {
    if (relay) said.forEach(relay);
    else for (const { who, doc, ...t } of said) server?.publish(at(who, doc), JSON.stringify({ doc, ...t }));
    return said;
  }
  /** While a doc is open: each second, a write by another connection is asked after (`data_version`); each minute,
   * a part that reads the clock is asked again, so what it says of now is said again. */
  let ticking: Timer | undefined;
  let minute = 0;
  function ticks() {
    if (ticking) return;
    minute = Date.now();
    const stop = () => void (clearInterval(ticking), (ticking = undefined));
    ticking = setInterval(() => {
      if (!opened.size || isUnavailable()) return stop();
      const clock = Date.now() - minute >= 60_000;
      if (clock) {
        since?.tick();
        minute = Date.now();
      }
      // and what couldn't be told is asked again (`untold`, `owed`)
      if (pg) {
        if (clock) queueTell({ whole: false, blind: false, clock, tables: [] });
        if (untold) queueTell(untold);
        untold = undefined;
        return;
      }
      const due = clock || owed;
      owed = false;
      const run = () => {
        if (since) return (due || since.others()) && tell();
        if (due) return tell({ inv: { whole: false, blind: false, clock: true, tables: [] } });
      };
      if (!stored(run)) stop();
    }, 1000);
    ticking.unref();
  }

  /** The docs someone can read. */
  const list = (me: Who) => listIn(db(), me);

  /** Whether a doc, as someone sees it, holds a thing one of whose fields is just this (a file's name,
   * as it might be): so what's let out by a name is let out by the view. */
  const holds = (me: Who, doc: string, value: string) => {
    const view = viewFor(doc);
    return (
      view != null &&
      db()
        .query(`select 1 from ${view} d, json_tree(d.fields) f where d.who in (?, ?) and d.doc = ? and f.atom = ?`)
        .get(...both(me), doc, value) != null
    );
  };

  /** What a doc, as someone sees it, calls a value one of its things holds (a file's name): the `name` said beside it,
   * in the same fields. Said under two names, it is the first of them as SQLite sorts words; under none, null. */
  const called = (me: Who, doc: string, value: string) => {
    const view = viewFor(doc);
    if (view == null) return null;
    return db()
      .query<{ name: string | null }, [Who, Who, string, string]>(
        `select min((select nullif(trim(n.atom), '') from json_tree(d.fields) n
            where n.parent = f.parent and n.key = 'name')) name
          from ${view} d, json_tree(d.fields) f where d.who in (?, ?) and d.doc = ? and f.atom = ?`,
      )
      .get(...both(me), doc, value)!.name;
  };

  /** Keep what was read of a doc for someone who opens it (`Open`), and answer its top and its rev. */
  function joined(me: Who, doc: string, now: ReturnType<typeof whole>, gen: number) {
    const was = opened.get(at(me, doc));
    const top = tops(now.things, doc);
    const kept = top.nested || now.mayHold ? keep(top) : undefined;
    if (!kept) now.gots.forEach((g, i) => remember(g, was?.parts[i]));
    const n = (was?.n ?? 0) + 1;
    opened.set(at(me, doc), { who: me, doc, view: viewOf(doc), parts: now.parts, rev: now.rev, kept, gen, n });
    ticks();
    return { top, rev: now.rev };
  }

  /** Open a doc for someone: its top now, and its rev; what is kept of it is kept. */
  function join(as: Who, doc: string, ws?: Socket) {
    // one who, whether said as a number or as its words: kept as the view says it (todo 165)
    const me = both(as)[0];
    // what was written and not yet told (by another connection, seen at the next tick) is told now, as the tick
    // would: else what is kept of an open doc would be made anew below from what it is now, and its page never
    // told (review 039, finding 3)
    const still = () => (since ? since.still() : true);
    if (opened.size && !still()) tell();
    if (ws && !pages.has(ws)) return;
    // the same doc open on another page, and behind: told what it is behind on first, as what is kept of it is
    // made anew here (review 025)
    const was = opened.get(at(me, doc));
    if (was && behind(was)) {
      tell({ late: [was] });
      // Checking who's still here can close the page that asked to join.
      if (ws && !pages.has(ws)) return;
    }
    const fill = filled.get(at(me, doc));
    filled.delete(at(me, doc));
    // what is the same for each who opens it is kept once
    const now = fill?.gen === gen && still() ? fill.now : whole(me, doc, undefined, readNow().seen);
    return joined(me, doc, now, gen);
  }

  /** Open a doc for someone, on an async store or not. `then` is given its top and its rev as they are kept, before
   * anything more can be told of it: a page hears of it from there. */
  async function joinAsync(as: Who, doc: string, ws?: Socket, then?: (now: ReturnType<typeof joined>) => void) {
    const opens = (now: ReturnType<typeof joined>) => {
      then?.(now);
      return now;
    };
    const here = () => !ws || pages.has(ws);
    if (!pg) {
      const now = join(as, doc, ws);
      return now && opens(now);
    }
    const me = both(as)[0];
    if (!here()) return;
    const fill = filled.get(at(me, doc));
    filled.delete(at(me, doc));
    const g = gen;
    const now = fill?.gen === g ? fill.now : await wholeAsync(me, doc);
    if (!here()) return;
    const was = opened.get(at(me, doc));
    if (gen === g && !(was && (turns || was.rev !== now.rev))) return opens(joined(me, doc, now, g));
    // something changed as it was read, or another page of theirs has it open and has been told of it as it was, or is
    // being told: it is read in turn, and that page is told what it has now. Read and kept out of turn, one of the two
    // would be left as it was (review 096, finding 1)
    return inTurn(async () => {
      if (!here()) return;
      const now = await wholeAsync(me, doc);
      const isSorted = !!(await partsAsync(viewOf(doc)))[0]?.sort;
      // the page told of it here is one that may still come in, as wherever one is told (review 097, finding 1)
      if (opened.has(at(me, doc))) await checkPagesAsync();
      if (!here()) return;
      const was = opened.get(at(me, doc));
      if (was)
        deliver([was], () => {
          const told: Told[] = [];
          emitTo(told)(was, news(was, now, isSorted), now.parts);
          return told;
        });
      return opens(joined(me, doc, now, gen));
    });
  }

  /** Open a doc: what's in it now, and from here on its changes are told. */
  const open = (me: Who, doc: string) => join(me, doc)!.top;
  const openAsync = async (me: Who, doc: string) => (await joinAsync(me, doc))!.top;

  /** What's in a doc now, read once: its changes aren't told, and nothing is kept of it. */
  const read = (me: Who, doc: string) => tops(whole(me, doc).things, doc);
  const readAsync = async (me: Who, doc: string) =>
    pg ? tops((await wholeAsync(me, doc)).things, doc) : read(me, doc);

  function close(as: Who, docs: string[]) {
    const me = both(as)[0];
    for (const doc of docs) {
      const key = at(me, doc);
      const openDoc = opened.get(key);
      if (!openDoc || --openDoc.n > 0) continue;
      opened.delete(key);
    }
  }

  /** A write through a doc: no key adds, no fields delete, else some of its fields change it.
   * Refused in words (thrown), or answers what was told (nothing, where nobody has open what it changed).
   * `by` is the page that wrote, when a page did. */
  function write(me: Who, msg: Write, by?: Socket) {
    if (!hooks) throw new Error("use writeAsync() on an async store");
    validateWrite(msg);
    ownWrite = true;
    let out: ReturnType<typeof hooks.writeSync>;
    try {
      out = hooks.writeSync(me, msg, false);
    } catch (e) {
      throw new Error(refusal(e), { cause: e });
    } finally {
      ownWrite = false;
    }
    const { result, flushed } = out;
    if ("no" in result) throw new Error(result.no);
    // no row was written, so nothing is asked: refused by its being nothing, at no cost
    if (!result.changed) throw new Unchanged();
    if (by && !by.data.guest && provider?.touch && !isUnavailable()) {
      const session = unseal(by.data.link);
      if (session)
        try {
          void Promise.resolve(provider.touch(session)).catch(() => console.error(FAILED));
        } catch {
          console.error(FAILED);
        }
    }
    // it is kept: whatever telling it meets, the writer is answered done (todo 244)
    let said: Told[] = [];
    stored(() => (said = tell({ writer: me, by, inv: flushed })));
    return said;
  }

  /** Async write through a doc (commit-before-publish on `SnapshotStore` and `PostgresDocStore`; sync underneath on `LocalDocStore`). */
  async function writeAsync(
    me: Who,
    msg: Write,
    by?: Socket,
    authorize?: (tx?: unknown) => boolean | Promise<boolean>,
  ): Promise<Told[]> {
    if (hooks) return write(me, msg, by);
    validateWrite(msg);
    let said: Told[] = [];
    let result: Awaited<ReturnType<NonNullable<typeof snapHooks>["writeAsync"]>>;
    try {
      if (pg) {
        const check = by
          ? async (tx: unknown, wrote?: boolean) => {
              if (String(await currentAsync(by, tx)) === String(me)) return true;
              // let in as its write began and not after it: the write replaced its link
              if (wrote && !provider) by.data.next = (await pg.ownToken(me, tx)) ?? undefined;
              return false;
            }
          : authorize
            ? async (tx: unknown) => Boolean(await authorize(tx))
            : undefined;
        result = await pg.writeAsync(
          me,
          msg,
          async (flushed) => {
            said = await tellAsync({ writer: me, inv: toInv(flushed) });
          },
          pgWatcher,
          check,
        );
      } else {
        const check = by ? () => current(by) === me : authorize ? () => Boolean(authorize()) : undefined;
        result = await snapHooks!.writeAsync(
          me,
          msg,
          (flushed) => {
            stored(() => (said = tell({ writer: me, by, inv: toInv(flushed) })));
          },
          snapWatcher,
          check,
        );
      }
    } catch (e) {
      if (e instanceof FencedError || e instanceof RevokedError) throw e;
      throw new Error(refusal(e), { cause: e });
    }
    if ("no" in result) throw new Error(result.no);
    if (!result.changed) throw new Unchanged();
    if (by && !by.data.guest && provider?.touch && !isUnavailable()) {
      const session = unseal(by.data.link);
      if (session)
        try {
          await provider.touch(session);
        } catch (e) {
          if (e instanceof FencedError) {
            by.close(...FENCED);
            return said;
          }
          console.error(FAILED);
        }
    }
    return said;
  }

  /** Upgrade a page's socket, from this site's own pages alone. One that isn't let in is told so by its socket,
   * closed with 4401 and the words for why. A guest socket takes `?link=…` first, and the cookie with none. */
  const finishUpgrade = (
    req: BunRequest,
    s: Server<Socket["data"]>,
    { me, token, kept, isGuest }: ReturnType<typeof resolve>,
  ) => {
    const no =
      me != null
        ? undefined
        : token || provider
          ? SHUT[1]
          : "You need your link to come in: ask whoever invited you for it.";
    if (!s.upgrade(req, { data: { link: kept, who: me ?? "", docs: [], no, ...(isGuest && { guest: true }) } }))
      return new Response(null, { status: 400 });
  };
  const upgrade = (guest: boolean) => (req: BunRequest, s: Server<Socket["data"]>) => {
    server = s;
    if (isUnavailable()) return unavailableResponse();
    if (!here(req)) return new Response("not from here", { status: 403 });
    if (pg) {
      return resolveAsync(req, guest).then(
        (resolved) => finishUpgrade(req, s, resolved),
        (e: unknown) => orUnavailable(e),
      );
    }
    let resolved: ReturnType<typeof resolve>;
    try {
      resolved = resolve(req, guest);
    } catch (e) {
      return orUnavailable(e);
    }
    return finishUpgrade(req, s, resolved);
  };

  /** Routes for one page to spread into `Bun.serve({ routes })`: its shell bundle, the filled page at `path`
   * (cached once, unless `fresh`), and — when `guest` — its own socket taking `?link=…` from the address. `without`
   * is a selector: what it finds in the page is for something this app hasn't, and is left out of it. */
  function page(path: string, html: Shell, { fresh = false, guest = false, without = "" } = {}) {
    if (guest) hasGuest = true;
    const suffix = path === "/" ? "" : path;
    const from = `/_shell${suffix}`;
    let shell: Promise<string> | undefined;
    const load = (s: Server<Socket["data"]>) =>
      fetch(new URL(from, s.url)).then((r) =>
        !r.ok
          ? Promise.reject(new Error(`${from} isn't given: ${r.status}`))
          : without
            ? new HTMLRewriter()
                .on(without, { element: (el) => void el.remove() })
                .transform(r)
                .text()
            : r.text(),
      );
    // kept once given; not given, it is asked for again by the next request (review 024)
    const kept = (s: Server<Socket["data"]>) =>
      (shell ??= load(s).catch((e) => {
        shell = undefined;
        throw e;
      }));
    const serve = async (req: BunRequest, s: Server<Socket["data"]>) => {
      if (isUnavailable()) return unavailableResponse();
      try {
        const { me, token, isGuest } = await resolveAsync(req, guest);
        if (me == null && !guest && hasSignIn)
          return new Response(null, { status: 302, headers: { location: "/sign-in" } });
        if (me != null && token && !isGuest && provider?.touch) await provider.touch(token);
        const raw = await (fresh ? load(s) : kept(s)).catch((e: Error) => e);
        if (raw instanceof Error) return new Response(raw.message, { status: 503 });
        const fillElement = (el: HTMLRewriterTypes.Element, now: ReturnType<typeof whole>, doc: string, g = gen) => {
          const t = performance.now();
          for (const [k, f] of filled) if (t - f.t > 60_000) filled.delete(k);
          filled.set(at(me!, doc), { gen: g, t, now });
          el.setAttribute("rev", now.rev);
          el.setInnerContent(tops(now.things, doc).map(tag).join(""), { html: true });
        };
        const body =
          me == null && !guest
            ? raw
            : pg
              ? await new HTMLRewriter()
                  .on("catboat-doc", {
                    async element(el) {
                      if (guest) el.setAttribute("guest", "");
                      else if (hasSignIn) el.setAttribute("data-sign-in", "");
                      if (me == null) return;
                      const doc = el.getAttribute("doc");
                      if (!doc) return;
                      const g = gen;
                      fillElement(el, await wholeAsync(me, doc), doc, g);
                    },
                  })
                  .transform(new Response(raw))
                  .text()
              : new HTMLRewriter()
                  .on("catboat-doc", {
                    element(el) {
                      if (guest) el.setAttribute("guest", "");
                      else if (hasSignIn) el.setAttribute("data-sign-in", "");
                      if (me == null) return;
                      const doc = el.getAttribute("doc");
                      if (!doc) return;
                      fillElement(el, whole(me, doc, undefined, readNow().seen), doc);
                    },
                  })
                  .transform(raw);
        const headers: Record<string, string> = {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
        };
        if (guest) headers["referrer-policy"] = "no-referrer";
        return new Response(body, { headers });
      } catch (e) {
        return orUnavailable(e);
      }
    };
    const routes: Record<string, Shell | typeof serve | ReturnType<typeof upgrade>> = {
      [from]: html,
      [path]: serve,
    };
    if (guest) routes[`/_live${suffix}`] = upgrade(true);
    return routes;
  }

  const providerRoutes = provider?.routes
    ? Object.fromEntries(
        Object.entries(provider.routes).map(([k, fn]) => [
          k,
          async (req: BunRequest) => {
            if (isUnavailable()) return unavailableResponse();
            try {
              return await fn(req);
            } catch (e) {
              return orUnavailable(e);
            }
          },
        ]),
      )
    : undefined;
  const parseJsonWs = (ws: Socket, text: string | Buffer): Record<string, unknown> | undefined => {
    let m: Record<string, unknown> | undefined;
    try {
      m = JSON.parse(String(text)) as Record<string, unknown>;
    } catch {
      // malformed JSON is handled below as not a message
    }
    if (!m || typeof m !== "object" || Array.isArray(m)) {
      ws.send(JSON.stringify({ no: "that isn't a message" }));
      return undefined;
    }
    return m;
  };
  const closeWsDoc = (ws: Socket, m: Record<string, unknown>, me: Who): boolean => {
    if (typeof m.close !== "string") return false;
    const i = ws.data.docs.indexOf(m.close);
    if (i >= 0) {
      ws.data.docs.splice(i, 1);
      if (!ws.data.docs.includes(m.close)) ws.unsubscribe(at(me, m.close));
      close(me, [m.close]);
    }
    return true;
  };
  const parseWs = (ws: Socket, text: string | Buffer, me: Who): Record<string, unknown> | undefined => {
    const m = parseJsonWs(ws, text);
    if (!m) return undefined;
    if (hearers.some((h) => h.message(ws, m, me) === true)) return undefined;
    return closeWsDoc(ws, m, me) ? undefined : m;
  };
  const checkWsWrite = (m: Record<string, unknown>) => {
    if (
      "fields" in m === "patch" in m ||
      Object.keys(m).some(
        (k) => k !== "doc" && k !== "kind" && k !== "key" && k !== "fields" && k !== "patch" && k !== "mark",
      )
    )
      throw new No("a write names doc, kind and fields or patch (and key when editing or deleting)");
  };
  const finishOpen = (ws: Socket, me: Who, doc: string, revSeen: unknown, joined: { top: Thing[]; rev: string }) => {
    ws.data.docs.push(doc);
    ws.subscribe(at(me, doc));
    if (misreads(revSeen)) return void ws.close(...BEFORE);
    if (revSeen !== joined.rev) ws.send(JSON.stringify({ doc, rev: joined.rev, things: joined.top }));
  };
  /** A doc that can't be read is told so at its page, which would wait for it. */
  const unread = (ws: Socket, doc: string, e: unknown) => {
    console.error(`${viewOf(doc)} couldn't be asked:`, (e as Error).message);
    if (pages.has(ws)) ws.send(JSON.stringify({ doc, no: "that couldn't be read" }));
  };
  const wsTails = new WeakMap<Socket, Promise<void>>();
  const handleAsyncMessage = async (ws: Socket, text: string | Buffer) => {
    if (isUnavailable() || !pages.has(ws)) return;
    const me = await currentAsync(ws);
    if (!pages.has(ws)) return;
    if (me == null) return void ws.close(...SHUT);
    const m = parseJsonWs(ws, text);
    if (!m) return;
    for (const h of hearers) if (await h.message(ws, m, me)) return;
    if (!pages.has(ws) || closeWsDoc(ws, m, me)) return;
    if (typeof m.open === "string") {
      if (ws.data.docs.length >= OPEN)
        return void ws.send(JSON.stringify({ doc: m.open, no: "too many docs are open on this page" }));
      const doc = m.open;
      try {
        await joinAsync(me, doc, ws, (now) => finishOpen(ws, me, doc, m.rev, now));
      } catch (e) {
        if (pg!.passing(e)) throw e;
        unread(ws, doc, e);
      }
      return;
    }
    const mark = typeof m.mark === "number" ? m.mark : undefined;
    try {
      checkWsWrite(m);
      await writeAsync(me, m as Write, ws);
      if (mark !== undefined && pages.has(ws)) ws.send(JSON.stringify({ doc: m.doc, done: mark }));
    } catch (e) {
      if (e instanceof RevokedError) return void ws.close(...SHUT);
      if (pages.has(ws)) ws.send(JSON.stringify({ doc: m.doc, no: (e as Error).message, mark }));
    }
  };

  const logFail = () => console.error(FAILED);
  return {
    /** Do something around each write that SQL can't do alone: `f(me, write, run)` runs the write itself. */
    around: (f: Around) => {
      if (!sqliteStore) throw new Error("around() requires a SQLite DocStore");
      sqliteStore.around(f);
    },
    /** Do something inside each write's transaction once rows are written (`catboat/trail`). */
    recorded: (f: Recorded) => {
      if (!sqliteStore) throw new Error("recorded() requires a SQLite DocStore");
      sqliteStore.recorded(f);
    },
    /** Hear each page's messages before catboat does, and each page go: an assembly tried is so. */
    hear: (h: Hearer) => void hearers.push(h),
    /** Tell every page what changed in the store outside a write: what is done after one, as an assembly tried. */
    changed: () => {
      if (pg) queueTell({ whole: true, blind: false, tables: [] });
      else stored(() => tell());
    },
    /** Async `changed()` that awaits publishing all pending deltas (for Postgres / async stores). */
    changedAsync: async () => {
      if (pg) await tellAsync({ inv: { whole: true, blind: false, tables: [] } });
      else stored(() => tell());
    },
    /** How many open docs are behind what has been written: told after a write was answered, a view at a time. */
    behind: () => [...opened.values()].filter(behind).length,
    /** Snapshot of currently open docs, their refcounts, and last published revs. */
    heard: () => [...opened.values()].map(({ who, doc, n, rev }) => ({ who, doc, n, rev })),
    /** Register background cleanup/drain work to await on shutdown (`snapshotApp().stop()`). */
    onStop: (fn: () => void | Promise<void>) => void stoppers.push(fn),
    /** Run and await registered shutdown callbacks once. */
    drain: async () => {
      if (ticking) {
        clearInterval(ticking);
        ticking = undefined;
      }
      unwatchPg?.();
      unwatchPg = undefined;
      await tellTail;
      for (const fn of stoppers.splice(0)) await fn();
      await pg?.close();
    },
    /** The store, for what keeps its own record in it beside the app's (`catboat/files`). Always read freshly. */
    get db() {
      return db();
    },
    /** The underlying `DocStore` (local SQLite, fenced snapshot, or Postgres). */
    store,
    /** True when fenced or draining; HTTP routes answer `503` and WebSockets close with `1001`. */
    unavailable: isUnavailable,
    /** Close every open WebSocket immediately (used on lease loss and graceful shutdown; never `4401`). */
    closeAll,
    who,
    whoAsync,
    /** Who a request comes in as, allowing guest `?link=` alongside a provider when enabled (`catboat/files`). */
    whoOf: (req: BunRequest, guest = false) => resolve(req, guest).me,
    whoOfAsync: async (req: BunRequest, guest = false) => (await resolveAsync(req, guest)).me,
    /** Re-check a WebSocket's credential right now, answering its current `who` or `null` if revoked. */
    current,
    currentAsync,
    /** Whether any page registered via `s.page(..., { guest: true })` accepts `?link=…` (`catboat/files` reads this). */
    guest: () => hasGuest && allowGuests,
    /** Whether `catboat/files` may serve `who = 'anyone'` files without auth (`PUBLIC_FILES`, todo 209). */
    publicFiles: () => allowPublicFiles,
    list,
    listAsync: (me: Who) => (pg ? pg.list(me) : Promise.resolve(list(me))),
    holds,
    holdsAsync: (me: Who, doc: string, value: string) =>
      pg ? pg.holds(me, doc, value) : Promise.resolve(holds(me, doc, value)),
    called,
    calledAsync: (me: Who, doc: string, value: string) =>
      pg ? pg.called(me, doc, value) : Promise.resolve(called(me, doc, value)),
    hasViewAsync: (doc: string) => (pg ? pg.hasView(doc) : Promise.resolve(viewFor(doc) != null)),
    hasAssembliesForAsync: (me: Who) =>
      pg
        ? pg.hasAssembliesFor(me)
        : Promise.resolve(
            hasTable("doc_assemblies") &&
              hasTable("asks") &&
              db()
                .query(`select 1 from asks where who in (?, ?)`)
                .get(...both(me)) != null,
          ),
    read,
    readAsync,
    open,
    openAsync,
    close,
    write,
    writeAsync,
    page,
    /** The HTTP routes to spread into `Bun.serve({ routes: { ...s.page("/", page, { fresh: dev }), ...s.routes } })`:
     * a provider's, where someone signs in, with them. */
    routes: {
      "/_ready": () =>
        isUnavailable() ? unavailableResponse() : new Response("ok", { headers: { "cache-control": "no-store" } }),
      /** `/in/:link`: a visit by a person's own link signs this browser in as them. With a provider, a link
       * signs nobody in, unless its routes say what one does (`catboat/sign-in`: an invitation). */
      "/in/:link"(req: BunRequest<"/in/:link">) {
        if (isUnavailable()) return unavailableResponse();
        const finish = (ok: boolean) => {
          if (!ok) return new Response(SHUT[1], { status: 401 });
          req.cookies.set("link", req.params.link, {
            httpOnly: true,
            sameSite: "lax",
            secure: secure(req),
            maxAge: 31536000,
            path: "/",
          });
          return new Response(null, { status: 302, headers: { location: "/", "referrer-policy": "no-referrer" } });
        };
        if (provider) return finish(false);
        if (pg) return whoAsync(req.params.link).then((me) => finish(me != null));
        return finish(who(req.params.link) != null);
      },
      ...providerRoutes,
      /** `/out`: this browser is signed out. Its link is forgotten here, and still opens what it did; with a
       * provider, every page its session has open is closed, and then the session ends. It is a thing done
       * (POST) by this site's own page: a link to it, or another site's page, signs nobody out. */
      async "/out"(req: BunRequest<"/out">) {
        if (isUnavailable()) return unavailableResponse();
        if (req.method !== "POST")
          return new Response("the way out is POST alone", { status: 405, headers: { allow: "POST" } });
        if (!here(req)) return new Response("not from here", { status: 403 });
        if (!provider) req.cookies.delete({ name: "link", path: "/" });
        else {
          const session = req.cookies.get(provider.cookie);
          let kept: string;
          let known: boolean;
          const held = () => [...pages].filter((ws) => !ws.data.guest && ws.data.link === kept);
          try {
            kept = seal(session ?? "")!;
            known = !!session && (held().length > 0 || (await whoseAsync(kept)) != null);
          } catch (e) {
            return orUnavailable(e);
          }
          if (known && session) {
            try {
              await provider.out?.(session);
            } catch (e) {
              if (e instanceof FencedError) return unavailableResponse();
              console.error(FAILED);
            }
            req.cookies.delete({ name: provider.cookie, path: "/" });
            for (const ws of held()) ws.close(...SHUT);
          } else req.cookies.delete({ name: provider.cookie, path: "/" });
        }
        return new Response(null, { status: 303, headers: { location: "/" } });
      },
      /** `/live`: the route a page's socket comes in by, from this site's own pages alone (cookie only). */
      "/live": upgrade(false),
    },
    websocket: {
      open(ws: Socket) {
        if (isUnavailable()) return ws.close(...FENCED);
        if (ws.data.no) return ws.close(SHUT[0], ws.data.no);
        const first = !hasPage(ws.data.who);
        pages.add(ws);
        if (presence && first) {
          const whoKey = both(ws.data.who)[0];
          if (hooks) {
            db().run(`insert or ignore into catboat_present (who) values (?)`, [whoKey]);
            tell();
          } else if (pg) {
            void pg.present(whoKey, true).catch(logFail);
          } else
            void sqliteStore!
              .mutate((cur) => {
                cur.run(`insert or ignore into catboat_present (who) values (?)`, [whoKey]);
              })
              .catch((e) => {
                if (e instanceof FencedError) ws.close(...FENCED);
                else console.error(FAILED);
              });
        }
      },
      message(ws: Socket, text: string | Buffer) {
        if (pg) {
          const prev = wsTails.get(ws) ?? Promise.resolve();
          const next = prev.then(() => handleAsyncMessage(ws, text));
          wsTails.set(
            ws,
            next.catch((e: unknown) => {
              console.error("websocket message failed:", (e as Error).message);
              if (pages.has(ws)) ws.close(...UNCHECKED);
            }),
          );
          return;
        }
        if (isUnavailable()) return ws.close(...FENCED);
        // A session may have ended without a write.
        const me = current(ws);
        if (me == null) return ws.close(...SHUT);
        const m = parseWs(ws, text, me);
        if (!m) return;
        if (typeof m.open === "string") {
          if (ws.data.docs.length >= OPEN)
            return void ws.send(JSON.stringify({ doc: m.open, no: "too many docs are open on this page" }));
          // First catch up the pages already subscribed. This one starts with the current top.
          let joined: ReturnType<typeof join>;
          try {
            joined = join(me, m.open, ws);
          } catch (e) {
            if (e instanceof FencedError) return ws.close(...FENCED);
            return unread(ws, m.open, e);
          }
          if (!joined) return;
          finishOpen(ws, me, m.open, m.rev, joined);
          return;
        }
        // a write may carry a mark of the page's own (a number): it is answered with it, done or refused, to the
        // page alone. What changed is published, as to every page, before it is answered done. Require explicit
        // `fields` and known write keys so an old/malformed edit (`id`/`body`) never becomes an insert (review 055)
        const mark = typeof m.mark === "number" ? m.mark : undefined;
        try {
          checkWsWrite(m);
          if (hooks) {
            write(me, m as Write, ws);
            if (mark !== undefined) ws.send(JSON.stringify({ doc: m.doc, done: mark }));
          } else {
            void writeAsync(me, m as Write, ws).then(
              () => {
                if (mark !== undefined && pages.has(ws)) ws.send(JSON.stringify({ doc: m.doc, done: mark }));
              },
              (e: unknown) => {
                if (e instanceof FencedError) return void ws.close(...FENCED);
                if (e instanceof RevokedError) return void ws.close(...SHUT);
                if (pages.has(ws)) ws.send(JSON.stringify({ doc: m.doc, no: (e as Error).message, mark }));
              },
            );
          }
        } catch (e) {
          ws.send(JSON.stringify({ doc: m.doc, no: (e as Error).message, mark }));
        }
      },
      close(ws: Socket) {
        for (const h of hearers) h.close(ws);
        const had = pages.delete(ws);
        close(ws.data.who, ws.data.docs);
        if (presence && had && !hasPage(ws.data.who)) {
          const whoKey = both(ws.data.who)[0];
          if (hooks)
            stored(() => {
              db().run(`delete from catboat_present where who = ?`, [whoKey]);
              if (telling) pending = true;
              else tell();
            });
          else if (pg) {
            if (!isUnavailable()) void pg.present(whoKey, false).catch(logFail);
          } else if (!isUnavailable())
            void sqliteStore!
              .mutate((cur) => {
                cur.run(`delete from catboat_present where who = ?`, [whoKey]);
              })
              .catch((e) => {
                if (!(e instanceof FencedError)) console.error(FAILED);
              });
        }
      },
    },
  };
}
