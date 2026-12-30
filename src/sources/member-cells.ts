// A member's cells on a store, as their sources read, write and follow them (`SourceCells`, `../cells/source-types.ts`).
import type { Database } from "bun:sqlite";

import { cellFedBy, parsed, resolve, rowOf } from "../cells/cells.ts";
import { lookup } from "../cells/lookup.ts";
import type { Ground } from "../cells/source-store.ts";
import type { SourceCells, SourceCommit, StoredCells } from "../cells/source-types.ts";
import { reportSource, setFedCell } from "../cells/source-writes.ts";
import type { ChainDepth } from "./chain-depth.ts";
import type { Commits } from "./on-commit.ts";

export type BatchWrite = (work: (on: Database) => void) => Promise<void>;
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
