// Each member's sources, run from when the server starts, whether or not a page is open; and their credentials checked.
import type { Database } from "bun:sqlite";

import { FencedError } from "../../../../store/write.ts";
import { checksOn } from "../credentials/checks.ts";
import { credentials } from "../credentials/credentials.ts";
import { NET, type Net } from "../credentials/safe-fetch.ts";
import { sources } from "../sources.ts";
import { TIMERS, type Timers } from "../timers.ts";
import { together } from "./batch-writes.ts";
import { depths } from "./chain-depth.ts";
import { cellsOf } from "./member-cells.ts";
import { commitsOn } from "./on-commit.ts";
import type { Ground } from "./source-store.ts";

/** What compute runs its sources on: a clock (`timers`), and the net a fetch goes out on. An app with a doc of its own that
 * compute has too is refused; one with assemblies starts without it (`mayStart`). */
export type ComputeOptions = { timers?: Timers; net?: Net };

/** Run each member's sources on `ground` from now, and check each credential asked to be checked. */
export function runSources(ground: Ground, { timers = TIMERS, net = NET }: ComputeOptions = {}) {
  const { db } = ground;
  const run = { stop, stopped: false };
  /** A store another server has taken is written and read no more: compute stops. */
  const fenced = (e: unknown) => {
    if (e instanceof FencedError) stop();
    throw e;
  };
  const mutate: Ground["mutate"] = (work) => ground.mutate(work).catch(fenced);
  const batched = together(mutate, () => run.stopped);
  const keys = credentials(db, net);
  const sets = depths();

  const commits = commitsOn(ground, { mutate, stopped: () => run.stopped, stop });

  /** Each member whose sources are run, from the first they have until the member is gone: one whose last source is taken
   * away may have a post out still, which a source added again waits for. */
  const running = new Map<number, () => void>();
  /** Run the sources of each member who has any, and end those of each who is gone; `resumed`, as the server starts. */
  function members(resumed = false) {
    if (run.stopped) return;
    const now = new Map(
      db()
        .query<{ id: number; runs: number }, []>(
          `select id, exists (select 1 from catboat_cell c where c.member = m.id and c.path glob 'sources/*') runs
           from member m where not agent`,
        )
        .all()
        .map(({ id, runs }) => [id, runs]),
    );
    for (const [member, end] of running)
      if (!now.has(member)) {
        running.delete(member);
        end();
      }
    for (const [member, runs] of now) {
      if (!runs || running.has(member)) continue;
      const still = (on: Database) => {
        if (!on.query(`select 1 from member where id = ?`).get(member)) throw new Error("its member was taken away");
      };
      const cells = cellsOf(member, ground, {
        batched: (work) =>
          batched((on) => {
            still(on);
            work(on);
          }),
        sets,
        commits,
      });
      const end = sources(cells, timers, {
        web: async (url, credential, sent) => {
          // stopped in a turn of its own, as other members' sources may be starting in this one
          if (ground.fenced()) return Promise.reject(new FencedError()).catch(fenced);
          still(db());
          return keys.fetched(String(member), url, credential, sent);
        },
        mayNot: (credential, url) => keys.mayNot(String(member), credential, url),
        holds: (credential) => JSON.stringify(keys.kept(String(member), credential)),
        doc: (doc) => commits.docOf(member, doc),
        resumed,
      });
      running.set(member, end);
    }
  }

  const checks = checksOn(db, { keys, mutate, stopped: () => run.stopped });
  commits.heard(members);
  commits.heard(checks);
  members(true);
  checks();

  /** End every source, and begin none again: the app stops. */
  function stop() {
    run.stopped = true;
    commits.end();
    for (const end of running.values()) end();
    running.clear();
  }
  return run;
}
