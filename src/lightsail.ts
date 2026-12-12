// lightsail: a doc is a view of its own, `doc_<first word> (who, doc, kind, key, fields)`, all joined as `docs`;
// and a link is a row of `link (token, who, label)`: a person's own (label null), or one made for an agent (its
// name). Its token is the link as it's kept: as it is, or sealed where a secret is said (`seal`, in SQL too).
// Read is select. Write is insert, update or delete on the doc's view. Who hears is its difference.
import type { Database } from "bun:sqlite";

import type { BunRequest, HTMLBundle, Server, ServerWebSocket } from "bun";

import { attrs, element, held, owns } from "./attrs.ts";
import { seals } from "./seal.ts";
import { touched } from "./touched.ts";

export type Who = string | number;
export type Write = { doc: string; kind: string; key?: Who | null; fields?: object | null };
type Socket = ServerWebSocket<{ link: string; who: Who; docs: string[]; no?: string }>;
type Thing = { kind: string; key: Who | string; fields: Record<string, unknown> | null };
/** A thing told to whoever has its doc open: held inside another, it is told where it stands. */
/** A thing new at a doc's top says where it stands there: `after` the thing before it (null: first). */
type Told = Thing & { who: Who; doc: string; held?: 1; after?: [string, Who | string] | null; rev?: string };
type Shell = HTMLBundle | ((req: BunRequest) => Response | Promise<Response>);

export type Lightsail = ReturnType<typeof lightsail>;

/** A refusal in words fit to be read, from what is done around a write (`around`): said as it is. */
export class No extends Error {}

/** What is done around a write, where SQL can't do it alone (a change of the store's shape): `run` is the write. */
export type Around = (me: Who, write: Write, run: () => void) => void;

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

/** `secret`, if one is said, is what links are sealed with: long, unguessable, and kept where the store isn't.
 * With none, a link is kept as it is. It is said once for a store: after `members(db, sql, { secret })`,
 * `lightsail(db)` has the same. */
export function lightsail(db: Database, secret?: string) {
  const { seal } = seals(db, secret);
  // each doc someone has open (by how many pages), and what they have been told is in it
  db.run(`create temp table if not exists heard (who, doc, n, things, primary key (who, doc))`);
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
  // two names as one, whatever is in them
  const pair = (a: unknown, b: unknown) => JSON.stringify([a, b]);
  const name = (t: Thing) => pair(t.kind, t.key);
  const rev = (things: string) => Bun.hash(things).toString(36);
  // a thing, and what it holds inside it (`attrs`); a kind that isn't an element's makes none
  const tag = ({ kind, key, fields }: Thing): string =>
    !element(kind)
      ? ""
      : `<${kind}${attrs(key, fields)
          .map(([k, v]) => ` ${k}="${Bun.escapeHTML(v)}"`)
          .join("")}>${held(fields).map(tag).join("")}</${kind}>`;
  /** What a doc has at its top: each thing it says that no thing in it holds. A view says every thing as a
   * row (so a write finds it), and a holder says again those it holds: nesting is how they are said. */
  const tops = (things: string): Thing[] & { nested?: true } => {
    const all = JSON.parse(things) as Thing[];
    // a thing held says its kind as each row does: with no more of them than rows, nothing is held
    if (!holding(things, all.length)) return all;
    const inside = new Set<string>();
    const mark = (list: Thing[]) => {
      for (const t of list) {
        const h = held(t.fields);
        for (const x of h) inside.add(name(x));
        mark(h);
      }
    };
    mark(all);
    return Object.assign(
      all.filter((t) => !inside.has(name(t))),
      { nested: true as const },
    );
  };
  /** Whether a doc's text says more things than its rows: whether any thing in it holds another. A field's
   * words can't say `"kind":` so, for their quotes are escaped. */
  const holding = (things: string, rows: number) => {
    let n = 0;
    for (let at = things.indexOf('"kind":'); at !== -1; at = things.indexOf('"kind":', at + 7))
      if (++n > rows) return true;
    return false;
  };
  /** Every thing a doc says, at any depth, once each: what is its own, and which it holds, as one text.
   * Said twice, the first is it (the query's fault, which an assembly tried on a copy says: `lightsail/assemblies`). */
  const flat = (things: Thing[], into = new Map<string, string>()) => {
    for (const t of things) {
      const inside = held(t.fields);
      if (!into.has(name(t))) into.set(name(t), JSON.stringify([owns(t.fields), inside.map(name)]));
      flat(inside, into);
    }
    return into;
  };
  let server: Server<Socket["data"]> | undefined;
  /** Every page's socket that is open. */
  const pages = new Set<Socket>();
  const SHUT = [4401, "That link opens nothing."] as const;
  /** What is done around each write (`around`). */
  const arounds: Around[] = [];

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
    const open = Map.groupBy(
      db.query<{ who: Who; doc: string; things: string }, []>(`select who, doc, things from heard`).all(),
      (h) => h.who,
    );
    for (const [who, docs] of open) {
      const reads = new Map<string, string>();
      for (const [view, of] of Map.groupBy(docs, (d) => viewOf(d.doc))) {
        if (!could(view)) continue;
        if (of.length < TOGETHER) for (const { doc } of of) reads.set(doc, ask(who, doc));
        else if (viewFor(of[0]!.doc)) for (const d of askAll(who, view)) reads.set(d.doc, d.things);
      }
      for (const { doc, things } of docs)
        if (could(viewOf(doc))) said.push(...difference(who, doc, things, reads.get(doc) ?? "[]"));
    }
    return said;
  });

  /** What is to be told of one person's one doc, read before (`things`) and now. */
  function difference(who: Who, doc: string, things: string, now: string): Told[] {
    if (now === things) return [];
    // a thing is told by who it is, wherever it stands: when what is its own changes, or what it holds. One
    // the doc holds at its top is told whole, and new there is put there; one held inside another is
    // told whole too, to every place it stands (`held`), and new, it comes with what holds it
    const [before, after] = [tops(things), tops(now)];
    const top = new Map(before.map((t) => [name(t), t]));
    const had = new Set(top.keys());
    const inside: Thing[] = [];
    let put: Thing[];
    let is: Map<string, string> | undefined;
    if (!before.nested && !after.nested) {
      // where nothing is held, before or now, a thing at the top is all there is: its fields say it whole
      put = after.filter((t) => {
        const was = top.get(name(t));
        top.delete(name(t));
        return !was || JSON.stringify(was.fields) !== JSON.stringify(t.fields);
      });
    } else {
      const was = flat(before);
      is = flat(after);
      put = after.filter((t) => !top.delete(name(t)) || was.get(name(t)) !== is!.get(name(t)));
      // one inside a holder that is told whole is told with it; one inside a holder that isn't, by itself
      const seen = new Set(after.map(name));
      const told = new Set(put.map(name));
      const within = (list: Thing[], whole: boolean) => {
        for (const t of list) {
          const n = name(t);
          if (!whole && !seen.has(n) && was.has(n) && was.get(n) !== is!.get(n)) inside.push(t);
          if (!whole) seen.add(n);
          within(held(t.fields), whole);
        }
      };
      for (const t of after) within(held(t.fields), told.has(name(t)));
    }
    // gone from the top and held nowhere is gone; gone from the top into a holder is told only in its holder,
    // and the page moves it there (`lightsail-doc`)
    const gone = [...top.values()].filter((t) => !is?.has(name(t))).map((t) => ({ ...t, fields: null }));
    db.run(`update heard set things = ? where who = ? and doc = ?`, [now, who, doc]);
    // one new at the top goes where the doc's query puts it: last, unless a thing comes after it, and then after the
    // thing before it (none: first). Each an element's (`attrs`): the page has no other
    const shown = after.filter((t) => element(t.kind));
    const where = (t: Thing) => {
      const n = shown.findIndex((s) => name(s) === name(t));
      if (n < 0 || n === shown.length - 1) return {};
      const before = shown[n - 1];
      return { after: before ? ([before.kind, before.key] as [string, Who]) : null };
    };
    const told: Told[] = [
      ...gone.map((t) => ({ who, doc, ...t })),
      ...put.map((t) => ({ who, doc, ...t, ...(had.has(name(t)) ? {} : where(t)) })),
      ...inside.map((t) => ({ who, doc, ...t, held: 1 as const })),
    ];
    // the last of it says the doc's rev as it is now: a page whose socket comes back asks with it
    if (told.length) told.at(-1)!.rev = rev(now);
    return told;
  }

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

  function join(me: Who, doc: string) {
    const things = ask(me, doc);
    db.run(`insert into heard values (?, ?, 1, ?) on conflict do update set n = n + 1, things = excluded.things`, [
      me,
      doc,
      things,
    ]);
    return things;
  }

  /** Open a doc: what's in it now, and from here on its changes are told. */
  const open = (me: Who, doc: string) => tops(join(me, doc));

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
    // a doc whose view has no trigger for such a write takes none: nothing is written
    if (/^cannot modify doc_\w+ because it is a view$/.test(message)) return "nothing changed";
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
      throw new Error(refusal(e));
    }
    // no row was written, so nothing is asked: refused by its being nothing, at no cost
    if (changes() === before) throw new Error("nothing changed");
    return tell(by);
  }

  /** Upgrade a page's socket, from this site's own pages alone. One that isn't let in is told so by its socket,
   * closed with 4401 and the words for why. A carried socket takes `?link=…` alone and never falls back to a cookie. */
  const upgrade = (carried: boolean) => (req: BunRequest, s: Server<Socket["data"]>) => {
    server = s;
    if (!here(req)) return new Response("not from here", { status: 403 });
    // with no link, or one that opens nothing, a socket is let in only to be told so (`no`), in words:
    // refused outright, a browser can't tell its page why, and the page could only guess, and go on trying
    const link = carried ? (new URL(req.url).searchParams.get("link") ?? "") : (req.cookies.get("link") ?? "");
    // a socket holds its link as the store does, sealed
    const kept = seal(link)!;
    const me = whose(kept);
    const no = me != null ? undefined : carried || link ? SHUT[1] : "You need your link to come in.";
    if (!s.upgrade(req, { data: { link: kept, who: me ?? "", docs: [], no } }))
      return new Response(null, { status: 400 });
  };

  /** Routes for one page to spread into `Bun.serve({ routes })`: its shell bundle, the filled page at `path`
   * (cached once, unless `fresh`), and — when `carried` — its own socket taking `?link=…` from the address. */
  function page(path: string, html: Shell, { fresh = false, carried = false } = {}) {
    const suffix = path === "/" ? "" : path;
    const from = `/_shell${suffix}`;
    let shell: Promise<string> | undefined;
    const load = (s: Server<Socket["data"]>) => fetch(new URL(from, s.url)).then((r) => r.text());
    const serve = async (req: BunRequest, s: Server<Socket["data"]>) => {
      const raw = await (fresh ? load(s) : (shell ??= load(s)));
      const me = who(carried ? new URL(req.url).searchParams.get("link") : req.cookies.get("link"));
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
    /** Tell every page what changed in the store outside a write: what is done after one, as an assembly tried. */
    changed: () => void tell(),
    /** The store, for what keeps its own record in it beside the app's (`lightsail/files`). */
    db,
    who,
    list,
    holds,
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
          const things = join(me, m.open);
          const now = rev(things);
          // a page that has it already (filled, or open before its socket went) says its rev: as it is, it is
          // told nothing; else it is told its top whole, in one, and puts it right where it stands
          if (typeof m.rev === "string") {
            if (m.rev !== now) ws.send(JSON.stringify({ doc: m.open, rev: now, things: tops(things) }));
            return;
          }
          // its top, as the filled page has it: a thing held comes inside what holds it; the last says its rev
          const top = tops(things);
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
        pages.delete(ws);
        close(ws.data.who, ws.data.docs);
      },
    },
  };
}
