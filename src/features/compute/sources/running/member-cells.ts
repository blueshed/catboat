// A member's cells, as their sources reach them (`Cells`, src/features/compute/sources/source-types.ts): what is kept for each source, and each write of
// theirs, made in a commit with whatever else is asked for at once.
import type { Database } from "bun:sqlite";

import { fedBy, lookup, parsed, resolve, rowOf } from "../../cells/cells.ts";
import { sayCell, setCell } from "../../cells/source-writes.ts";
import type { Cells, Kept } from "../source-types.ts";
import type { depths } from "./chain-depth.ts";
import type { Commits } from "./on-commit.ts";
import type { Ground } from "./source-store.ts";

export type Batched = (work: (on: Database) => void) => Promise<void>;

/** What a member's sources read of what is kept for them, in the database `at` gives. */
const keptFor = (member: number, at: () => Database): Kept => ({
  entries: () =>
    at()
      .query<{ path: string; value: string | null; asked: number }, [number]>(
        `select path, value, asked from catboat_cell where member = ? and path glob 'sources/*' and path not glob 'sources/*/*'
           and formula is null order by path`,
      )
      .all(member)
      .map(({ path, value, asked }) => [path.slice("sources/".length), parsed(value), asked]),
  get: (path) => lookup(at(), member, "", path),
  post: (id) => {
    const kept = at()
      .query<{ asks: string; why: string | null }, [number, string]>(
        `select asks, why from catboat_post where member = ? and source = ?`,
      )
      .get(member, id);
    return kept ? { asks: kept.asks, why: kept.why ?? undefined } : undefined;
  },
  day: (credential) => {
    const kept = at()
      .query<{ day: string; posts: number }, [number, string]>(
        `select day, posts from catboat_credential_posts where member = ? and credential = ?`,
      )
      .get(member, credential);
    return kept ? { day: Date.parse(kept.day), posts: kept.posts } : undefined;
  },
});

/** What `into` says of the source that feeds it, where that says `why`, or is `late`. */
const behind = (why?: string, late?: boolean) => (late ? "asked, and not answered yet" : why);

/** A member's cells, as their sources reach them; `batched`, how they are written. */
export function cellsOf(
  member: number,
  ground: Pick<Ground, "db" | "bags">,
  { batched, sets, commits }: { batched: Batched; sets: ReturnType<typeof depths>; commits: Commits },
): Cells {
  const { db } = ground;
  /** How many sets there had been when each source last asked how deep they go. */
  const asked = new Map<string, number>();
  const commit: Cells["commit"] = async (work) => {
    let done: ReturnType<typeof work>;
    await batched((on) => {
      done = work({
        ...keptFor(member, () => on),
        set: (into, value, type, by) => {
          const changed = on.transaction(() => setCell(on, member, into, value, type, by))();
          if (changed) sets.changed(by.depth, changed);
          ground.bags?.kept(on, member, by.id);
          return !!changed;
        },
        say: (id, why, into, late) => sayCell(on, member, `sources/${id}`, why, into, behind(why, late)),
        posted: (id, { asks, why }) =>
          on.run(
            `insert into catboat_post (member, source, asks, why) values (?1, ?2, ?3, ?4)
             on conflict (member, source) do update set asks = ?3, why = ?4`,
            [member, id, asks, why ?? null],
          ),
        counted: (credential, { day, posts }) =>
          on.run(
            `insert into catboat_credential_posts (member, credential, day, posts) values (?1, ?2, ?3, ?4)
             on conflict (member, credential) do update set day = ?3, posts = ?4`,
            [member, credential, new Date(day).toISOString(), posts],
          ),
      });
    });
    return done!;
  };
  return {
    ...keptFor(member, db),
    commit,
    been: (id, path) => [...(ground.bags?.been(member, id) ?? []), lookup(db(), member, "", path)],
    since: (id, into) =>
      db()
        .query<{ at: string }, [number, string, string]>(
          `select s.at from catboat_source_set s join catboat_cell c on c.member = s.member and c.path = ?3 and c.at = s.at
           where s.member = ?1 and s.source = ?2`,
        )
        .get(member, id, fedBy(into))?.at,
    depth: (id, path) => {
      const since = asked.get(id) ?? 0;
      asked.set(id, sets.count());
      return sets.after(since, path === undefined ? undefined : resolve(member, "", path));
    },
    set: (...of) => commit((on) => on.set(...of)),
    // what is said already isn't written again, as a write is an upload on a snapshot store
    say: async (id, why, into, late) => {
      const source = `sources/${id}`;
      const said = rowOf(db(), member, source)?.error === (why ?? null);
      const fed = into === undefined ? null : rowOf(db(), member, fedBy(into));
      const now = behind(why, late);
      const told =
        fed?.formula !== null ||
        (now === undefined ? !fed.trouble?.startsWith(`${source}: `) : fed.trouble === `${source}: ${now}`);
      if (!said || !told) await commit((on) => on.say(id, why, into, late));
    },
    heard: commits.heard,
    tap: commits.tap,
  };
}
