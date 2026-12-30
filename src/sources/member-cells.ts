// A member's cells on a store, as their sources read, write and follow them (`SourceCells`, `../cells/source-entry.ts`).
import type { Database } from "bun:sqlite";

import { cellFedBy, overlaps, parsed, resolve, rowOf } from "../cells/cells.ts";
import { lookup } from "../cells/lookup.ts";
import { reportSource, setFedCell, settle } from "../cells/recalculate.ts";
import type { Ground, Read, SourceCells, SourceCommit, StoredCells } from "../cells/source-entry.ts";
import { isStoreGone, logged } from "../core/write.ts";

type BatchWrite = (work: (on: Database) => void) => Promise<void>;
type RunningOn = { batchWrite: BatchWrite; chains: ChainDepth; commits: Commits };

export function memberCells(
  member: number,
  { db, bags }: Pick<Ground, "db" | "bags">,
  { batchWrite, chains, commits }: RunningOn,
): SourceCells {
  /** From where each source's chains are counted: how many times sources had set cells by then. */
  const countedFrom = new Map<string, number>();

  const startChain = (id: string) => void countedFrom.set(id, chains.setCount());

  const inCommit = (on: Database): SourceCommit => ({
    ...storedCells(member, () => on),
    set(into, value, type, by) {
      const changed = on.transaction(() => setFedCell(on, member, into, value, type, by))();
      if (changed) chains.recordSet(by.depth, changed);
      bags?.kept(on, member, by.id);
      return !!changed;
    },
    report: (id, why, into, waiting) =>
      reportSource(on, member, `sources/${id}`, why, into, whyOutOfDate(why, waiting)),
    recordPost: (id, { question, why }) =>
      on.run(
        `insert into catboat_post (member, source, asks, why) values (?1, ?2, ?3, ?4)
         on conflict (member, source) do update set asks = ?3, why = ?4`,
        [member, id, question, why ?? null],
      ),
    recordDay: (credential, { began, posts }) =>
      on.run(
        `insert into catboat_credential_posts (member, credential, day, posts) values (?1, ?2, ?3, ?4)
         on conflict (member, credential) do update set day = ?3, posts = ?4`,
        [member, credential, new Date(began).toISOString(), posts],
      ),
  });

  const commit: SourceCells["commit"] = async (work) => {
    let result: ReturnType<typeof work>;
    await batchWrite((on) => {
      result = work(inCommit(on));
    });
    return result!;
  };

  /** Whether the store says already what a report would: it isn't written again, as a write is an upload on a snapshot
   * store. */
  function isReported(id: string, why?: string, into?: string, waiting?: boolean) {
    const source = `sources/${id}`;
    if (rowOf(db(), member, source)?.error !== (why ?? null)) return false;
    const fed = into === undefined ? null : rowOf(db(), member, cellFedBy(into));
    // with no cell there, or one since made a formula, there is nothing to say on it
    if (fed?.formula !== null) return true;
    const trouble = whyOutOfDate(why, waiting);
    return trouble === undefined ? !fed.trouble?.startsWith(`${source}: `) : fed.trouble === `${source}: ${trouble}`;
  }

  return {
    ...storedCells(member, db),
    commit,
    set: (...of) => commit((on) => on.set(...of)),
    async report(...of) {
      if (!isReported(...of)) await commit((on) => on.report(...of));
    },
    valuesSince: (id, path) => [...(bags?.been(member, id) ?? []), lookup(db(), member, "", path)],
    // the time that the source set it is the cell's own time, unless the cell was set since
    lastSet: (id, into) =>
      db()
        .query<{ at: string }, [number, string, string]>(
          `select s.at from catboat_source_set s join catboat_cell c on c.member = s.member and c.path = ?3 and c.at = s.at
           where s.member = ?1 and s.source = ?2`,
        )
        .get(member, id, cellFedBy(into))?.at,
    startChain,
    takeChainDepth(id, path) {
      const since = countedFrom.get(id) ?? 0;
      startChain(id);
      return chains.deepestSince(since, path === undefined ? undefined : resolve(member, "", path));
    },
    onChange: commits.onChange,
    onEachCommit: commits.onEachCommit,
  };
}

/** What a member's sources read, from the database that `at` gives. */
const storedCells = (member: number, at: () => Database): StoredCells => ({
  entries: () =>
    at()
      .query<{ path: string; value: string | null; asked: number }, [number]>(
        `select path, value, asked from catboat_cell where member = ? and path glob 'sources/*' and path not glob 'sources/*/*'
           and formula is null order by path`,
      )
      .all(member)
      .map(({ path, value, asked }) => [path.slice("sources/".length), parsed(value), asked]),
  get: (path) => lookup(at(), member, "", path),
  lastPost(id) {
    const post = at()
      .query<{ question: string; why: string | null }, [number, string]>(
        `select asks question, why from catboat_post where member = ? and source = ?`,
      )
      .get(member, id);
    return post ? { question: post.question, why: post.why ?? undefined } : undefined;
  },
  credentialDay(credential) {
    const day = at()
      .query<{ began: string; posts: number }, [number, string]>(
        `select day began, posts from catboat_credential_posts where member = ? and credential = ?`,
      )
      .get(member, credential);
    return day ? { began: Date.parse(day.began), posts: day.posts } : undefined;
  },
});

/** What the cell that a source feeds says of it. */
const whyOutOfDate = (why?: string, waiting?: boolean) => (waiting ? "asked, and not answered yet" : why);

// Tells the members' sources of each commit on the store, and keeps the docs they read until a commit changes them.

export type Commits = ReturnType<typeof followCommits>;
type Compute = { mutate: Ground["mutate"]; isStopped: () => boolean; stop: () => void };

/** Follow the commits on `ground` from now. Where a commit finds that the store has gone, compute is stopped. */
export function followCommits(ground: Ground, { mutate, isStopped, stop }: Compute) {
  const { db } = ground;
  const eachCommit = new Set<() => void>();
  const afterCommits = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const docs = docCache(ground);

  const unwatch = ground.watch((tables) => {
    docs.forgetChanged(tables);
    // one that is stopped while a commit is being told may still hear of it
    if (isStopped()) return;
    try {
      workOutUnsettled();
      for (const see of [...eachCommit]) see();
    } catch (e) {
      if (!isStoreGone(e)) throw e;
      return stop();
    }
    timer ??= setTimeout(tellTogether);
  });

  /** A cell that the app's own SQL changed (`store.mutate`) is marked, and no member's write has worked it out. */
  function workOutUnsettled() {
    if (!db().query(`select 1 from catboat_cell_dirty limit 1`).get()) return;
    mutate((on) => settle(on, true)).catch((e: unknown) => {
      if (!isStoreGone(e)) logged("working out what the app's SQL changed failed:", e);
    });
  }

  function tellTogether() {
    timer = undefined;
    try {
      for (const hear of [...afterCommits]) hear();
    } catch (e) {
      if (isStoreGone(e)) return stop();
      logged("looking at the members' sources failed, to be tried again after the next write:", e);
    }
  }

  return {
    readDoc: docs.read,
    /** Hear that something was committed: once for commits that come together. */
    onChange: (hear: () => void) => listen(afterCommits, hear),
    /** Hear each commit, as it is made. */
    onEachCommit: (see: () => void) => listen(eachCommit, see),
    stop() {
      clearTimeout(timer);
      unwatch();
      afterCommits.clear();
    },
  };
}

function listen(listeners: Set<() => void>, listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** What the members' doc sources last read, by member and doc, kept until a commit writes a table that its view reads. */
function docCache(ground: Ground) {
  const kept = new Map<string, Read>();
  let commits = 0;
  return {
    forgetChanged(tables: string[]) {
      commits++;
      for (const [key, { reads }] of kept)
        if (tables.includes("*") || tables.some((table) => reads!.has(table))) kept.delete(key);
    },
    /** A doc as an agent of the member's reads it, so that nothing an agent may not see, such as a link, reaches a cell. */
    read: async (member: number, doc: string) => {
      const key = `${member} ${doc}`;
      const known = kept.get(key);
      if (known) return known;
      const before = commits;
      const read = await ground.read(`compute/${member}`, doc);
      // what was read may be from before a commit that has come since
      if (read.reads && before === commits) kept.set(key, read);
      return read;
    },
  };
}

// How long a chain of sources is, each setting what the next one reads. A source that is fed by what it sets, by way of others,
// would otherwise run for ever. The rule, and where each part of it is:
//
//   1. a source that sets a cell is one further along the chain than what led to it (`setBy`, `./kinds.ts`)
//   2. here it is remembered how far along each cell was set, and so what the next source to read it is led by
//   3. each kind of source asks that as it hears of a change (`takeChainDepth`), and sets its own cell with it
//   4. past `LONGEST_CHAIN` a source stops, until it is changed. A post stops before it is sent (`./kinds.ts`)

/** Remembers, for each cell, the last source that changed it, whether by setting it or by way of the formulas that read what
 * it set, and how long the chain was that led there. */
export function trackChainDepth() {
  const byMember = new Map<number, Map<string, { depth: number; order: number }>>();
  let sets = 0;

  return {
    /** A source, `depth` along its chain, has changed cells, each given as `<member>/<path>`. */
    recordSet(depth: number, changed: Set<string>) {
      sets++;
      for (const key of changed) {
        const slash = key.indexOf("/");
        const member = Number(key.slice(0, slash));
        const cells = byMember.get(member) ?? new Map<string, { depth: number; order: number }>();
        byMember.set(member, cells.set(key.slice(slash + 1), { depth, order: sets }));
      }
    },
    /** How many times sources have set cells so far: what `deepestSince` counts from. */
    setCount: () => sets,
    /** The longest chain, after the first `since` sets, that changed what `target` reads; or, with none, any cell. */
    deepestSince(since: number, target?: ReturnType<typeof resolve>) {
      let deepest = 0;
      if (since === sets) return deepest;
      for (const [member, cells] of byMember) {
        if (target && target.member !== "*" && target.member !== member) continue;
        for (const [path, { depth, order }] of cells)
          if (order > since && depth > deepest && (!target || overlaps(path, target.path))) deepest = depth;
      }
      return deepest;
    },
  };
}
type ChainDepth = ReturnType<typeof trackChainDepth>;
