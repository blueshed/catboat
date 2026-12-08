// simple: a document is a view, `document (who, doc, kind, id, body)`, and a link is a row of
// `link (token, who)`. Read is select. Write is insert, update or delete on the view. Who hears
// is its difference.
import type { Database } from "bun:sqlite";
import type { BunRequest, Server, ServerWebSocket } from "bun";

export type Who = string | number;
export type Write = {
  doc: string;
  kind: string;
  id?: Who | null;
  body?: object | null;
};
type Socket = ServerWebSocket<{ who: Who; docs: string[] }>;
type Said = {
  who: Who;
  doc: string;
  kind: string;
  id: Who;
  body: string | null;
};

export type Simple = ReturnType<typeof simple>;

export function simple(db: Database) {
  // what each person has open, and what they have been told of it
  db.run(`create temp table if not exists open (who, doc, n, primary key (who, doc))`);
  db.run(`create temp table if not exists heard (who, doc, kind, id, body)`);
  const now = `select who, doc, kind, id, body from document where (who, doc) in (select who, doc from open)`;
  const thing = ({ kind, id, body }: Said) => ({
    kind,
    id,
    body: body && JSON.parse(body),
  });
  let server: Server<Socket["data"]> | undefined;

  /** Whose link this is, or null. */
  const who = (link?: string | null) =>
    db.query<{ who: Who }, [string]>(`select who from link where token = ?`).get(link ?? "")?.who ?? null;

  /** Tell everyone what changed in what they have open. Answers what was told. */
  const tell = db.transaction(() => {
    const said = db
      .query<Said, []>(
        `select who, doc, kind, id, null body from heard except select who, doc, kind, id, null from (${now})`,
      )
      .all()
      .concat(db.query<Said, []>(`${now} except select * from heard`).all());
    if (said.length) db.run(`delete from heard; insert into heard ${now}`);
    for (const s of said) server?.publish(`${s.who} ${s.doc}`, JSON.stringify({ doc: s.doc, ...thing(s) }));
    return said.map((s) => ({ who: s.who, doc: s.doc, ...thing(s) }));
  });

  /** The documents someone can read. */
  const list = (me: Who) =>
    db
      .query<{ doc: string }, [Who]>(`select distinct doc from document where who = ?`)
      .all(me)
      .map((d) => d.doc);

  /** Open a document: what's in it now, and from here on its changes are told. */
  function open(me: Who, doc: string) {
    db.run(`insert into open values (?, ?, 1) on conflict do update set n = n + 1`, [me, doc]);
    db.run(`delete from heard where who = ? and doc = ?`, [me, doc]);
    db.run(`insert into heard select * from document where who = ? and doc = ?`, [me, doc]);
    return db.query<Said, Who[]>(`select * from heard where who = ? and doc = ?`).all(me, doc).map(thing);
  }

  function close(me: Who, docs: string[]) {
    for (const doc of docs) db.run(`update open set n = n - 1 where who = ? and doc = ?`, [me, doc]);
    db.run(`delete from open where n = 0`);
    db.run(`delete from heard where (who, doc) not in (select who, doc from open)`);
  }

  /** A write through a document: no id adds, no body deletes, else some of a body changes it.
   * Refused in words (thrown), or answers what was told. */
  function write(me: Who, { doc, kind, id, body }: Write) {
    // an id comes back from a page as an attribute: words, whatever it was
    const at = `who = ? and doc = ? and kind = ? and cast(id as text) = cast(? as text)`;
    const json = JSON.stringify(body ?? {});
    try {
      if (id == null) db.run(`insert into document (who, doc, kind, body) values (?, ?, ?, ?)`, [me, doc, kind, json]);
      else if (body == null) db.run(`delete from document where ${at}`, [me, doc, kind, id]);
      else db.run(`update document set body = json_patch(body, ?) where ${at}`, [json, me, doc, kind, id]);
    } catch (e) {
      // a rule on a table refuses by its name
      throw new Error((e as Error).message.replace(/^[A-Z ]+ constraint failed: /, ""));
    }
    const said = tell();
    if (!said.length) throw new Error("nothing changed");
    return said;
  }

  return {
    who,
    list,
    open,
    close,
    write,
    /** `/in/:link`: a visit signs this browser in as whoever the link is. */
    in(req: BunRequest<"/in/:link">) {
      if (who(req.params.link) == null) return new Response("That link opens nothing.", { status: 401 });
      req.cookies.set("link", req.params.link, {
        httpOnly: true,
        sameSite: "lax",
        secure: new URL(req.url).protocol === "https:",
        maxAge: 31536000,
        path: "/",
      });
      return new Response(null, {
        status: 302,
        headers: { location: "/", "referrer-policy": "no-referrer" },
      });
    },
    /** `/live`: the route a page's socket comes in by. */
    live(req: BunRequest, s: Server<Socket["data"]>) {
      server = s;
      const me = who(req.cookies.get("link"));
      if (me == null) return new Response("who?", { status: 401 });
      if (!s.upgrade(req, { data: { who: me, docs: [] } })) return new Response(null, { status: 400 });
    },
    websocket: {
      message(ws: Socket, text: string) {
        const m = JSON.parse(text);
        const me = ws.data.who;
        if (m.close) {
          const i = ws.data.docs.indexOf(m.close);
          if (i < 0) return;
          ws.data.docs.splice(i, 1);
          if (!ws.data.docs.includes(m.close)) ws.unsubscribe(`${me} ${m.close}`);
          return close(me, [m.close]);
        }
        if (m.open) {
          ws.data.docs.push(m.open);
          ws.subscribe(`${me} ${m.open}`);
          for (const t of open(me, m.open)) ws.send(JSON.stringify({ doc: m.open, ...t }));
          return;
        }
        try {
          write(me, m);
        } catch (e) {
          ws.send(JSON.stringify({ doc: m.doc, no: (e as Error).message }));
        }
      },
      close(ws: Socket) {
        close(ws.data.who, ws.data.docs);
      },
    },
  };
}
