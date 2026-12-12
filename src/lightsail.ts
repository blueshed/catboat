// lightsail: a doc is a view of its own, `doc_<first word> (who, doc, kind, key, fields)`, all joined as `docs`;
// and a link is a row of `link (token, who, label)`: a person's own (label null), or one made for an agent (its
// name). Its token is the link as it's kept: as it is, or sealed where a secret is said (`seal`, in SQL too).
// Read is select. Write is insert, update or delete on the doc's view. Who hears is told its delta.
import type { Database } from "bun:sqlite";

import type { BunRequest, HTMLBundle, Server, ServerWebSocket } from "bun";

import { attrs, element, split } from "./attrs.ts";
import { delta, keep, type Kept, pair, rev, type Said, type Thing, tops } from "./delta.ts";
import { seals } from "./seal.ts";
import { touched } from "./touched.ts";

export type Who = string | number;
export type Write = { doc: string; kind: string; key?: string | number | null; fields?: object | null };
export type Socket = ServerWebSocket<{ link: string; who: Who; docs: string[]; no?: string }>;
/** A thing told to whoever has its doc open (`delta`). */
type Told = Said & { who: Who; doc: string };
type Shell = HTMLBundle | ((req: BunRequest) => Response | Promise<Response>);

export type Lightsail = ReturnType<typeof lightsail>;

/** A refusal in words fit to be read, from what is done around a write (`around`): said as it is. */
export class No extends Error {}

/** A write that wrote no row: refused by its being nothing. Known by what it is, not by its words (todo 81), so an
 * app's own refusal in the same words is the app's. */
export class Unchanged extends Error {
  constructor() {
    super("nothing changed");
  }
}

/** What is done around a write, where SQL can't do it alone (a change of the store's shape): `run` is the write. */
export type Around = (me: Who, write: Write, run: () => void) => void;

/** A part that hears a page's messages (`hear`): each, read, and whose page it is, before lightsail does anything
 * with it; answering true, it was the part's own, and lightsail does no more. It hears a page go too. */
export type Hearer = { message: (ws: Socket, m: Record<string, any>, me: Who) => boolean; close: (ws: Socket) => void };

/** The view a doc is said by, and a write goes through: `doc_` and its name's first word (`order/10248` is
 * `doc_order`). Each has its own triggers, so a write is heard by its own doc's alone. */
export const viewOf = (doc: string) => `doc_${doc.split("/")[0]}`;

/** How many docs one page may have open: each is asked again after a write to a table it reads. */
export const OPEN = 64;

/** Whether a request is from this site's own pages: it says no origin, or this one. An origin that is no
 * address ("null": a sandboxed frame, a file) is not here either. */
export const here = (req: Request) => {
  const origin = req.headers.get("origin");
  return origin == null || (URL.canParse(origin) && new URL(origin).host === req.headers.get("host"));
};

/** The link a request comes with: a carried page's own in its address (`?link=…`) first, then the browser's
 * cookie. A page that isn't carried has the cookie alone. */
export const linkOf = (req: BunRequest, carried: boolean) =>
  (carried ? new URL(req.url).searchParams.get("link") : null) ?? req.cookies.get("link");

/** `secret`, if one is said, is what links are sealed with: long, unguessable, and kept where the store isn't.
 * With none, a link is kept as it is. It is said once for a store: after `members(db, sql, { secret })`,
 * `lightsail(db)` has the same. */
export function lightsail(db: Database, secret?: string) {
  const { seal } = seals(db, secret);
  // each doc someone has open (by how many pages), and what is kept of what they have been told is in it (`Kept`),
  // its rev apart so a doc that reads the same is known so without the rest
  db.run(`create temp table if not exists heard (who, doc, n, rev, kept, primary key (who, doc))`);
  // the view a doc is said by, if it is one: its name is checked before it is put in SQL, and no other
  // doc's view is worked out to read it (`docs` would work out every one: Northwind's members, 12 times
  // slower so; review 016)
  const viewFor = (doc: string) => {
    const view = viewOf(doc);
    const there =
      /^doc_[a-z][a-z0-9_]*$/.test(view) &&
      db.query(`select 1 from sqlite_master where type = 'view' and name = ?`).get(view);
    return there ? view : null;
  };
  const things = `json_group_array(json_object('kind', kind, 'key', key, 'fields', json(fields))) things`;
  // one person's one doc, whole, as its view orders it: asked so, the view reads only what is theirs
  const ask = (who: Who, doc: string) => {
    const view = viewFor(doc);
    if (!view) return "[]";
    return db
      .query<{ things: string }, [Who, string]>(`select ${things} from ${view} where who = ? and doc = ?`)
      .get(who, doc)!.things;
  };
  // all one person's open docs of one view, read in one asking: the view is worked out once for them all, where
  // asked one at a time it is worked out again for each (Northwind, two hundred orders open: 99 ms one by one, 2.5 ms
  // so). A doc with nothing in it has no row here
  const askAll = (who: Who, view: string) =>
    db
      .query<{ doc: string; things: string }, [Who, Who]>(
        `select doc, ${things} from ${view} where who = ? and doc in (select doc from heard where who = ?) group by doc`,
      )
      .all(who, who);
  /** How many docs of one view someone has open before they are asked together: asking one by one names each,
   * which the view can search by, so a few are quicker so. */
  const TOGETHER = 3;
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
  const SHUT = [4401, "That link opens nothing."] as const;
  /** What is done around each write (`around`). */
  const arounds: Around[] = [];
  /** What hears a page's messages before lightsail does (`hear`). */
  const hearers: Hearer[] = [];

  /** Whose a link is, by how it's kept (sealed), or null. */
  const whose = (kept: string, agent = false) =>
    db
      .query<{ who: Who }, [string, number]>(`select who from link where token = ? and (label is not null) = ?`)
      .get(kept, agent ? 1 : 0)?.who ?? null;

  /** Whose link this is, or null: a person's own opens a page, one made for an agent opens the door. */
  const who = (link: string | null | undefined, agent = false) => whose(seal(link ?? "")!, agent);

  /** Since it was last asked, whether a doc's view could have changed: it reads a table written. */
  const since = touched(db);

  /** A person's own link, as it's kept now. */
  const own = db.query<{ token: string }, [Who]>(`select token from link where who = ? and label is null`);

  /** What changed in what anyone has open: each person's open docs that a write could have changed are asked
   * again, and only one that no longer reads as it did is looked into. */
  const changed = db.transaction(() => {
    const said: Told[] = [];
    const could = since();
    // a doc read the same, before and now, by many (one list shared) is worked out once for them all
    const worked = new Map<string, { told: Said[]; rev: string; kept: string }>();
    const open = Map.groupBy(
      db.query<{ who: Who; doc: string; rev: string }, []>(`select who, doc, rev from heard`).all(),
      (h) => h.who,
    );
    // what is kept of one is read only where its delta is worked out: most a write leaves as they were (todo 124)
    const kept = db.query<{ kept: string }, [Who, string]>(`select kept from heard where who = ? and doc = ?`);
    for (const [who, docs] of open) {
      const reads = new Map<string, string>();
      for (const [view, of] of Map.groupBy(docs, (d) => viewOf(d.doc))) {
        if (!could(view)) continue;
        if (of.length < TOGETHER) for (const { doc } of of) reads.set(doc, ask(who, doc));
        else if (viewFor(of[0]!.doc)) for (const d of askAll(who, view)) reads.set(d.doc, d.things);
      }
      for (const { doc, rev: was } of docs) {
        const now = reads.get(doc) ?? "[]";
        const is = could(viewOf(doc)) && rev(now);
        if (!is || is === was) continue;
        const both = `${was} ${is}`;
        if (!worked.has(both)) {
          const [told, next] = delta(JSON.parse(kept.get(who, doc)!.kept) as Kept, now, is);
          worked.set(both, { told, rev: is, kept: JSON.stringify(next) });
        }
        const w = worked.get(both)!;
        db.run(`update heard set rev = ?, kept = ? where who = ? and doc = ?`, [w.rev, w.kept, who, doc]);
        for (const t of w.told) said.push({ who, doc, ...t });
      }
    }
    return said;
  });

  /** Tell everyone what changed in what they have open, once it is kept. Answers what was told.
   * A page whose link opens nothing now (replaced, or its member removed) is closed first, and told none of it:
   * a replaced link's page would hear the new one. But the page that wrote, its own link replaced by its own
   * write, stays in by the new one, and hears it. */
  function tell(by?: Socket) {
    for (const ws of pages) {
      if (whose(ws.data.link) != null) continue;
      const mine = ws === by && own.get(ws.data.who);
      if (mine) ws.data.link = mine.token;
      else ws.close(...SHUT);
    }
    const said = changed();
    for (const { who, doc, ...t } of said) server?.publish(pair(who, doc), JSON.stringify({ doc, ...t }));
    return said;
  }

  /** The docs someone can read. */
  const list = (me: Who) =>
    db
      .query<{ doc: string }, [Who]>(`select distinct doc from docs where who = ?`)
      .all(me)
      .map((d) => d.doc);

  /** Whether a doc, as someone sees it, holds a thing one of whose fields is just this (a file's name,
   * as it might be): so what's let out by a name is let out by the view. */
  const holds = (me: Who, doc: string, value: string) => {
    const view = viewFor(doc);
    return (
      view != null &&
      db
        .query(`select 1 from ${view} d, json_tree(d.fields) f where d.who = ? and d.doc = ? and f.atom = ?`)
        .get(me, doc, value) != null
    );
  };

  /** Open a doc for someone: its top now, and its rev; what is kept of it is kept (`Kept`). */
  function join(me: Who, doc: string) {
    const things = ask(me, doc);
    const [top, now] = [tops(things), rev(things)];
    db.run(
      `insert into heard values (?, ?, 1, ?, ?) on conflict do update set n = n + 1, rev = excluded.rev, kept = excluded.kept`,
      [me, doc, now, JSON.stringify(keep(top))],
    );
    return { top, rev: now };
  }

  /** Open a doc: what's in it now, and from here on its changes are told. */
  const open = (me: Who, doc: string) => join(me, doc).top;

  /** What's in a doc now, read once: its changes aren't told, and nothing is kept of it. */
  const read = (me: Who, doc: string) => tops(ask(me, doc));

  function close(me: Who, docs: string[]) {
    for (const doc of docs) db.run(`update heard set n = n - 1 where who = ? and doc = ?`, [me, doc]);
    db.run(`delete from heard where n <= 0`);
  }

  /** Why the store refused a write, in words fit to be read: the app's own (a trigger's `raise`, a named
   * check), never the store's, which name its tables. */
  function refusal(e: unknown) {
    const { code, message } = e as { code?: string; message: string };
    if (e instanceof No) return message;
    if (code === "SQLITE_CONSTRAINT_TRIGGER") return message;
    if (code === "SQLITE_CONSTRAINT_CHECK") return message.replace("CHECK constraint failed: ", "");
    console.error("a write the app has no words for:", message);
    return "that couldn't be written";
  }

  /** A write through a doc: no key adds, no fields delete, else some of its fields change it.
   * Refused in words (thrown), or answers what was told (nothing, where nobody has open what it changed).
   * `by` is the page that wrote, when a page did. */
  function write(me: Who, { doc, kind, key, fields }: Write, by?: Socket) {
    if (typeof doc !== "string" || typeof kind !== "string") throw new Error("a write names its doc and its kind");
    if (fields != null && (typeof fields !== "object" || Array.isArray(fields)))
      throw new Error("fields are a set of named values");
    // a key comes back from a page as an attribute: words, whatever it was
    const at = `who = ? and doc = ? and kind = ? and cast(key as text) = cast(? as text)`;
    const json = JSON.stringify(fields ?? {});
    const changes = () => db.query<{ n: number }, []>(`select total_changes() n`).get()!.n;
    const before = changes();
    // a doc no view says takes no write: nothing is written, as nothing is
    const view = viewFor(doc);
    const run = () => {
      if (!view) return;
      if (key == null)
        db.run(`insert into ${view} (who, doc, kind, fields) values (?, ?, ?, ?)`, [me, doc, kind, json]);
      else if (fields == null) db.run(`delete from ${view} where ${at}`, [me, doc, kind, key]);
      else db.run(`update ${view} set fields = json_patch(fields, ?) where ${at}`, [json, me, doc, kind, key]);
    };
    try {
      // what is done around a write wraps it, the last said outermost
      arounds.reduce<() => void>((inner, f) => () => f(me, { doc, kind, key, fields }, inner), run)();
    } catch (e) {
      // a doc whose view has no trigger for such a write takes none: nothing is written
      if (/^cannot modify doc_\w+ because it is a view$/.test((e as Error).message)) throw new Unchanged();
      throw new Error(refusal(e));
    }
    // no row was written, so nothing is asked: refused by its being nothing, at no cost
    if (changes() === before) throw new Unchanged();
    return tell(by);
  }

  /** Upgrade a page's socket, from this site's own pages alone. One that isn't let in is told so by its socket,
   * closed with 4401 and the words for why. A carried socket takes `?link=…` first, and the cookie with none. */
  const upgrade = (carried: boolean) => (req: BunRequest, s: Server<Socket["data"]>) => {
    server = s;
    if (!here(req)) return new Response("not from here", { status: 403 });
    // with no link, or one that opens nothing, a socket is let in only to be told so (`no`), in words:
    // refused outright, a browser can't tell its page why, and the page could only guess, and go on trying
    const link = linkOf(req, carried) ?? "";
    // a socket holds its link as the store does, sealed
    const kept = seal(link)!;
    const me = whose(kept);
    const no = me != null ? undefined : link ? SHUT[1] : "You need your link to come in.";
    if (!s.upgrade(req, { data: { link: kept, who: me ?? "", docs: [], no } }))
      return new Response(null, { status: 400 });
  };

  /** Routes for one page to spread into `Bun.serve({ routes })`: its shell bundle, the filled page at `path`
   * (cached once, unless `fresh`), and — when `carried` — its own socket taking `?link=…` from the address. */
  function page(path: string, html: Shell, { fresh = false, carried = false } = {}) {
    const suffix = path === "/" ? "" : path;
    const from = `/_shell${suffix}`;
    let shell: Promise<string> | undefined;
    const load = (s: Server<Socket["data"]>) =>
      fetch(new URL(from, s.url)).then((r) =>
        r.ok ? r.text() : Promise.reject(new Error(`${from} isn't given: ${r.status}`)),
      );
    // kept once given; not given, it is asked for again by the next request (review 024)
    const kept = (s: Server<Socket["data"]>) =>
      (shell ??= load(s).catch((e) => {
        shell = undefined;
        throw e;
      }));
    const serve = async (req: BunRequest, s: Server<Socket["data"]>) => {
      const raw = await (fresh ? load(s) : kept(s)).catch((e: Error) => e);
      if (raw instanceof Error) return new Response(raw.message, { status: 503 });
      const me = who(linkOf(req, carried));
      const body =
        me == null && !carried
          ? raw
          : new HTMLRewriter()
              .on("lightsail-doc[doc]", {
                element(el) {
                  if (carried) el.setAttribute("carried", "");
                  if (me == null) return;
                  const doc = el.getAttribute("doc");
                  if (!doc) return;
                  const things = ask(me, doc);
                  el.setAttribute("rev", rev(things));
                  el.setInnerContent(tops(things).map(tag).join(""), { html: true });
                },
              })
              .transform(raw);
      const headers: Record<string, string> = {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      };
      if (carried) headers["referrer-policy"] = "no-referrer";
      return new Response(body, { headers });
    };
    const routes: Record<string, Shell | typeof serve | ReturnType<typeof upgrade>> = {
      [from]: html,
      [path]: serve,
    };
    if (carried) routes[`/_live${suffix}`] = upgrade(true);
    return routes;
  }

  return {
    /** Do something around each write that SQL can't do alone: `f(me, write, run)` runs the write itself. */
    around: (f: Around) => void arounds.push(f),
    /** Hear each page's messages before lightsail does, and each page go: an assembly tried is so. */
    hear: (h: Hearer) => void hearers.push(h),
    /** Tell every page what changed in the store outside a write: what is done after one, as an assembly tried. */
    changed: () => void tell(),
    /** The store, for what keeps its own record in it beside the app's (`lightsail/files`). */
    db,
    who,
    list,
    holds,
    read,
    open,
    close,
    write,
    page,
    /** The HTTP routes to spread into `Bun.serve({ routes: { ...s.page("/", page, { fresh: dev }), ...s.routes } })`. */
    routes: {
      /** `/in/:link`: a visit by a person's own link signs this browser in as them. */
      "/in/:link"(req: BunRequest<"/in/:link">) {
        if (who(req.params.link) == null) return new Response(SHUT[1], { status: 401 });
        req.cookies.set("link", req.params.link, {
          httpOnly: true,
          sameSite: "lax",
          // behind a proxy that ends TLS, the request itself is plain: the proxy says what it was
          secure: (req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol).startsWith("https"),
          maxAge: 31536000,
          path: "/",
        });
        return new Response(null, { status: 302, headers: { location: "/", "referrer-policy": "no-referrer" } });
      },
      /** `/out`: this browser is signed out. Its link is forgotten here, and still opens what it did. It is a
       * thing done (POST) by this site's own page: a link to it, or another site's page, signs nobody out. */
      "/out"(req: BunRequest<"/out">) {
        if (req.method !== "POST")
          return new Response("the way out is POST alone", { status: 405, headers: { allow: "POST" } });
        if (!here(req)) return new Response("not from here", { status: 403 });
        req.cookies.delete({ name: "link", path: "/" });
        return new Response(null, { status: 303, headers: { location: "/" } });
      },
      /** `/live`: the route a page's socket comes in by, from this site's own pages alone (cookie only). */
      "/live": upgrade(false),
    },
    websocket: {
      open(ws: Socket) {
        if (ws.data.no) return ws.close(SHUT[0], ws.data.no);
        pages.add(ws);
      },
      message(ws: Socket, text: string | Buffer) {
        let m: Record<string, any> | undefined;
        try {
          m = JSON.parse(String(text));
        } catch {}
        if (!m || typeof m !== "object" || Array.isArray(m))
          return void ws.send(JSON.stringify({ no: "that isn't a message" }));
        // a link is asked each time: one that went by no write of anyone's opens nothing from then on
        const me = whose(ws.data.link);
        if (me == null) return ws.close(...SHUT);
        if (hearers.some((h) => h.message(ws, m, me))) return;
        if (typeof m.close === "string") {
          const i = ws.data.docs.indexOf(m.close);
          if (i < 0) return;
          ws.data.docs.splice(i, 1);
          if (!ws.data.docs.includes(m.close)) ws.unsubscribe(pair(me, m.close));
          return close(me, [m.close]);
        }
        if (typeof m.open === "string") {
          if (ws.data.docs.length >= OPEN)
            return void ws.send(JSON.stringify({ doc: m.open, no: "too many docs are open on this page" }));
          ws.data.docs.push(m.open);
          ws.subscribe(pair(me, m.open));
          const { top, rev: now } = join(me, m.open);
          // a page that has it already (filled, or open before its socket went) says its rev: as it is, it is
          // told nothing; else it is told its top whole, in one, and puts it right where it stands
          if (typeof m.rev === "string") {
            if (m.rev !== now) ws.send(JSON.stringify({ doc: m.open, rev: now, things: top }));
            return;
          }
          // its top, as the filled page has it: a thing held comes inside what holds it; the last says its rev
          top.forEach((t, n) =>
            ws.send(JSON.stringify({ doc: m.open, ...t, ...(n === top.length - 1 && { rev: now }) })),
          );
          return;
        }
        // a page loaded before the library said key and fields (todo 91) would add where it means to change
        if ("id" in m || "body" in m)
          return void ws.send(JSON.stringify({ doc: m.doc, no: "This page is from before an update: load it again." }));
        // a write may carry a mark of the page's own (a number): it is answered with it, done or refused, to the
        // page alone. What changed is published, as to every page, before it is answered done
        const mark = typeof m.mark === "number" ? m.mark : undefined;
        try {
          write(me, m as Write, ws);
          if (mark !== undefined) ws.send(JSON.stringify({ doc: m.doc, done: mark }));
        } catch (e) {
          ws.send(JSON.stringify({ doc: m.doc, no: (e as Error).message, mark }));
        }
      },
      close(ws: Socket) {
        for (const h of hearers) h.close(ws);
        pages.delete(ws);
        close(ws.data.who, ws.data.docs);
      },
    },
  };
}
