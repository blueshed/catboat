// Compute: each member's cells, values and formulas over other cells, shared between members, on the page's own
// socket. It is shinko (`src/shinko/`, a copy), and each member is a shinko person named by their member id, so
// `/2/headcount` is member 2's headcount cell and `~/headcount` is one's own. A page sends
// `{ compute: { id, verb, args } }` on `/live`, a verb of `get set def rm ls watch share unshare unwatch`, and is
// answered `{ compute: { id, ok | error } }`; a watch is told `{ compute: { watch, value, type? } }` as it changes.
// `{ compute: "hello" }` is answered `{ compute: { hello: name } }`, who the page is (`catboat/the-compute` asks it
// first). A formula is shinko's language (`src/shinko/formula.ts`): pure and bounded, it reads only the cells it
// names, so a member writes one with no approval. `app(db, sql, { compute: true })` wires it, or `compute(s)` on a
// catboat of one's own. Each person is kept in the store, in `catboat_compute_snapshot` and `catboat_compute_change`,
// and nothing leaves until it is. A member's sources (`src/sources.ts`), a cron, a bag, a fetch or a doc said at
// `~/sources/<id>`, are run by the server from when it starts, page or none. A draft's page in Preview asks its
// trial's copy of the store, which has a compute of its own (`computeIn`, `catboat/assemblies`). A page keeps the member's credentials
// for their fetches (`src/credentials.ts`) with verbs of its own: `credential [name, { host, header or query,
// value }]` keeps one, `credentials []` tells their names, hosts and where they go, `forget [name]` lets one go, and
// `check [name or { name, host, header or query, value }, url]` says how an address answers one, kept or only given.
import type { Database } from "bun:sqlite";

import { type Catboat, type Socket, viewOf, type Who } from "./catboat.ts";
import { credentials, credentialTables, NET, type Net } from "./credentials.ts";
import type { Json, Message } from "./shinko/core.ts";
import { person } from "./shinko/person.ts";
import { Peer, type Snapshot, type Transport } from "./shinko/shinko.ts";
import type { Change, Store } from "./shinko/store.ts";
import { type Event, type Reply, type Request, serve } from "./shinko/wire.ts";
import { sources, TIMERS, type Timers } from "./sources.ts";
import { isLocalDocStore } from "./store.ts";

/** The tables a store keeps its members' compute in: a snapshot of each person, and the changes since. */
export function computeTables(db: Database) {
  db.run(`create table if not exists catboat_compute_snapshot (who text primary key, n integer not null,
      json text not null);
    create table if not exists catboat_compute_change (who text not null, n integer not null, json text not null,
      primary key (who, n))`);
}

/** A person's shinko store, in catboat's: a change is taken only if it is the next after the last saved. */
function kept(s: Catboat, who: string, run: <T>(work: (on: Database) => T) => Promise<T>): Store {
  return {
    load() {
      const row = s.db
        .query<{ n: number; json: string }, [string]>(`select n, json from catboat_compute_snapshot where who = ?`)
        .get(who);
      if (!row) return Promise.resolve(undefined);
      const changes = s.db
        .query<{ json: string }, [string, number]>(
          `select json from catboat_compute_change where who = ? and n > ? order by n`,
        )
        .all(who, row.n)
        .map((c) => JSON.parse(c.json) as Change);
      return Promise.resolve({ snapshot: JSON.parse(row.json) as Snapshot, n: row.n, changes });
    },
    append: (change) =>
      run((on) => {
        const { last } = on
          .query<{ last: number | null }, [string, string]>(
            `select coalesce((select max(n) from catboat_compute_change where who = ?),
              (select n from catboat_compute_snapshot where who = ?)) last`,
          )
          .get(who, who)!;
        if (last === null || change.n !== last + 1)
          throw new Error(`change ${change.n} doesn't follow change ${last}: is another writer on this person?`);
        on.run(`insert into catboat_compute_change (who, n, json) values (?, ?, ?)`, [
          who,
          change.n,
          JSON.stringify(change),
        ]);
      }),
    compact: (snapshot, n) =>
      run((on) => {
        on.run(`insert or replace into catboat_compute_snapshot (who, n, json) values (?, ?, ?)`, [
          who,
          n,
          JSON.stringify(snapshot),
        ]);
        on.run(`delete from catboat_compute_change where who = ? and n <= ?`, [who, n]);
      }),
  };
}

/** What a page says to compute and is answered: its ask, who it is, and how it is answered. */
type Heard = { request: unknown; me: Who; guest: boolean; said: (message: Reply | Event | { hello: string }) => void };

/** Compute over `s`'s store: each member's peer, opened when first asked for, and the sources it says. `all` opens
 * each member kept as it starts, so their sources run with no page open, as a live app's do; a copy of the store opens
 * only who is asked for. `stop` ends every source, for a store that is done with. */
function computing(s: Catboat, { timers = TIMERS, net = NET, all }: { timers?: Timers; net?: Net; all: boolean }) {
  const isLocal = isLocalDocStore(s.store);
  const run = <T>(work: (on: Database) => T): Promise<T> =>
    isLocal ? Promise.resolve(s.db.transaction(() => work(s.db))()) : s.store.mutate(work as (on: Database) => never);
  const ready = run((on) => (computeTables(on), credentialTables(on)));
  const keys = credentials(s.db, net);
  /** The member's credential verbs, a page's: one is given at the member's own page, never at the door. */
  const credential = (me: string, verb: string, args: Json[]): unknown =>
    verb === "credentials"
      ? keys.told(me)
      : verb === "check"
        ? keys.check(me, args[0], args[1])
        : run(
            (on) =>
              void (verb === "credential"
                ? credentials(on).keep(me, args[0], args[1])
                : credentials(on).forget(me, args[0])),
          );

  // each write is heard by the doc sources, once it is done: each reads its doc again, to see if it reads otherwise
  const hearing = new Set<() => void>();
  let soon: ReturnType<typeof setTimeout> | undefined;
  s.recorded(() => () => {
    soon ??= setTimeout(() => {
      soon = undefined;
      for (const hear of [...hearing]) hear();
    });
  });
  /** A member's docs, read as they read them, through each doc's own view. */
  const docsOf = (name: string) => ({
    read(doc: string) {
      if (!s.db.query(`select 1 from sqlite_master where type = 'view' and name = ?`).get(viewOf(doc)))
        throw new Error(`no doc called ${doc}`);
      return s.read(Number(name), doc);
    },
    heard(hear: () => void) {
      hearing.add(hear);
      return () => hearing.delete(hear);
    },
  });
  const opened = new Map<string, Promise<Peer>>();
  const resumed = new Map<string, Promise<Peer>>();
  const served = new Map<object, Promise<ReturnType<typeof serve>>>();
  const running: (() => unknown)[] = [];
  let stopped = false;
  const isMember = (me: Who) => !!s.db.query<unknown, [Who]>(`select 1 from member where id = ? and not agent`).get(me);

  /** Made once a name and kept; one that failed is made again next time. */
  function once(kept: Map<string, Promise<Peer>>, name: string, make: () => Promise<Peer>) {
    let p = kept.get(name);
    if (!p) {
      p = make();
      kept.set(name, p);
      p.catch(() => kept.delete(name));
    }
    return p;
  }

  /** A member's peer, opened from the store the first time anyone asks for it (their page, or a message to them,
   * so a member with no page open is shared with and asked as one with). */
  const opening = (name: string) =>
    once(opened, name, async () => {
      await ready;
      if (!isMember(name)) throw new Error(`no member called ${name}`);
      return Peer.open(name, carry(name), kept(s, name, run));
    });

  /** And resumed: it says where it is to those it shares with, and asks those who share with it for a fresh copy.
   * A page waits for that; a message to it waits only for it to be open, since resuming sends to the very peers
   * that may be waiting for it (two members who share with each other, opened again after a restart). */
  const peerOf = (name: string) =>
    once(resumed, name, async () => {
      const peer = await opening(name);
      await peer.resume();
      // and what it says the server runs for it, once, from now
      const stop = await sources(person(peer), timers, {
        web: (url, credential) => keys.fetched(name, url, credential),
        docs: docsOf(name),
      });
      if (stopped) void stop();
      else running.push(stop);
      return peer;
    });

  // each member kept in the store is opened as the server starts, so their sources run with no page open
  if (all)
    void ready.then(() => {
      const kept = s.db.query<{ who: string }, []>(`select who from catboat_compute_snapshot`).all();
      for (const { who } of kept) void peerOf(who);
    });

  /** How a member's peer sends: to the peer it names, as JSON text would carry it, from whoever really sent it. */
  const carry =
    (from: string): Transport =>
    async (message) => {
      const to = await opening(message.to);
      void peerOf(message.to);
      await to.receive(from, JSON.parse(JSON.stringify(message)) as Message);
    };

  /** A page's ask, by `key` (its socket, or a frame's trial): a member's verbs, served as shinko serves a person.
   * A guest, an agent, or someone who isn't a member is answered that compute is a member's. */
  function hear(key: object, { request, me, guest, said }: Heard) {
    const id = (request as { id?: unknown } | null)?.id as number;
    if (guest || !isMember(me)) return said({ id, error: "compute is a member's" });
    const { verb, args } = (request ?? {}) as { verb?: unknown; args?: unknown };
    if (request !== "hello" && typeof verb === "string" && CREDENTIAL_VERBS.includes(verb))
      return void Promise.resolve()
        .then(() => credential(String(me), verb, Array.isArray(args) ? (args as Json[]) : []))
        .then(
          (ok) => said({ id, ok: (ok ?? null) as Json }),
          (e: unknown) => said({ id, error: (e as Error).message }),
        );
    let connection = served.get(key);
    if (!connection) {
      connection = peerOf(String(me)).then((peer) => serve(person(peer), said));
      served.set(key, connection);
    }
    // a person that couldn't be opened is said on each ask from this page; a page that comes again tries again
    // `"hello"` asks who the page is, as shinko's host says it (`{ hello: name }`), once the page's person is open
    void connection.then(
      (receive) => (request === "hello" ? said({ hello: String(me) }) : receive(request as Request)),
      (e: unknown) => said({ id, error: (e as Error).message }),
    );
  }

  /** The page gone: its watches end. */
  function close(key: object) {
    const connection = served.get(key);
    served.delete(key);
    // (one that couldn't be opened has nothing to close: it was said to the page)
    void connection?.then(
      (receive) => receive.close(),
      () => undefined,
    );
  }

  /** A verb asked once, as the member `me` (an agent at the door asks as the member its link stands for): any of a
   * page's but watch and unwatch, which go on telling, and a door answers once. */
  async function ask(me: Who, verb: unknown, args: unknown) {
    // a link a member made for an agent is `agent/<id>`, and acts as that member (`asks`)
    const member = s.db.query<{ member: Who }, [Who]>(`select member from asks where who = ?`).get(me)?.member;
    if (member == null || !isMember(member)) throw new Error("compute is a member's");
    if (verb === "credential" || verb === "forget")
      throw new Error("a credential is given and forgotten at the member's own page, never through the door");
    if (typeof verb !== "string" || !(ASKED as readonly string[]).includes(verb))
      throw new Error(`a verb is one of ${ASKED.join(", ")}`);
    if (verb === "credentials") return keys.told(String(member));
    if (verb === "check") {
      // a credential is checked at the door by its name: one given there would pass through the agent
      if (!Array.isArray(args) || typeof args[0] !== "string")
        throw new Error("at the door a credential is checked by its name: check [name, url]");
      return keys.check(String(member), args[0], args[1]);
    }
    if (!Array.isArray(args)) throw new Error("args is a list, as the verb takes them: get's is [path]");
    const verbs = person(await peerOf(String(member))) as unknown as Record<
      string,
      (...a: unknown[]) => Promise<unknown>
    >;
    return verbs[verb]!(...(args as unknown[]));
  }

  /** Every source ended, and none begun again. */
  function stop() {
    stopped = true;
    clearTimeout(soon);
    hearing.clear();
    for (const end of running.splice(0)) void end();
    for (const key of [...served.keys()]) close(key);
  }
  return { hear, close, ask, stop };
}

/** Hear `{ compute }` on every page's socket (`computing`), the live store's. A draft's page in Preview speaks
 * through the page it is tried in (`try`), and is the trial's to answer, on its copy of the store (`computeIn`). */
export function compute(s: Catboat, options: { timers?: Timers; net?: Net } = {}) {
  const live = computing(s, { ...options, all: true });
  s.hear({
    message(ws, m, me) {
      if (!("compute" in m) || m.try != null) return false;
      const said = (message: Reply | Event | { hello: string }) => void ws.send(JSON.stringify({ compute: message }));
      live.hear(ws, { request: m.compute, me, guest: !!ws.data.guest, said });
      return true;
    },
    close: (ws: Socket) => live.close(ws),
  });
  return { ask: live.ask };
}

/** Compute on a copy of the store, as a draft tried in Preview has (`catboat/assemblies`): the members' cells as they
 * were, with each source running from when one is asked for, and what is done there kept in the copy alone. */
export const computeIn = (t: Catboat) => computing(t, { all: false });

/** The verbs asked at the door: a page's, but watch and unwatch, and of the credential verbs credentials and check. */
export const ASKED = ["get", "set", "def", "rm", "ls", "share", "unshare", "credentials", "check"] as const;
const CREDENTIAL_VERBS = ["credential", "credentials", "forget", "check"];
