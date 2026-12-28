// Runs each member's sources from when the server starts, whether or not a page is open, and checks their credentials.
import type { Database } from "bun:sqlite";

import { FencedError } from "../../../../store/write.ts";
import { credentialChecker } from "../credentials/checks.ts";
import { credentials } from "../credentials/credentials.ts";
import { NET, type Net } from "../credentials/safe-fetch.ts";
import type { SourceServices } from "../source-types.ts";
import { runMemberSources } from "../sources.ts";
import { TIMERS, type Timers } from "../timers.ts";
import { batchWrites } from "./batch-writes.ts";
import { trackChainDepth } from "./chain-depth.ts";
import { memberCells } from "./member-cells.ts";
import { followCommits } from "./on-commit.ts";
import type { Ground } from "./source-store.ts";

/** What compute runs its sources on: a clock (`timers`), and the network that a fetch goes out on (`net`). */
export type ComputeOptions = { timers?: Timers; net?: Net };

/** Run each member's sources on `ground` from now, and check each credential that is asked to be checked. */
export function runSources(ground: Ground, { timers = TIMERS, net = NET }: ComputeOptions = {}) {
  const { db } = ground;
  const run = { stop, stopped: false };
  const isStopped = () => run.stopped;

  /** Once another server has taken the store, compute stops, and neither reads nor writes it again. */
  const stopIfFenced = (e: unknown) => {
    if (e instanceof FencedError) stop();
    throw e;
  };
  const mutate: Ground["mutate"] = (work) => ground.mutate(work).catch(stopIfFenced);
  const batchWrite = batchWrites(mutate, isStopped);
  const chains = trackChainDepth();
  const commits = followCommits(ground, { mutate, isStopped, stop });
  const memberCredentials = credentials(db, net);

  /** What stops each member's sources. A member stays here after their last source is taken away, until they are gone: a post
   * of theirs may still be out, and a source added again waits for it. */
  const running = new Map<number, () => void>();

  /** Run the sources of each member who has any, and stop those of each who is gone. */
  function updateMembers(resumed = false) {
    if (isStopped()) return;
    const members = membersAndSources(db());
    for (const [member, stopSources] of running)
      if (!members.has(member)) {
        running.delete(member);
        stopSources();
      }
    for (const [member, hasSources] of members)
      if (hasSources && !running.has(member)) running.set(member, startMember(member, resumed));
  }

  function startMember(member: number, resumed: boolean) {
    const cells = memberCells(member, ground, {
      batchWrite: (work) =>
        batchWrite((on) => {
          requireMember(on, member);
          work(on);
        }),
      chains,
      commits,
    });
    const who = String(member);
    const services: SourceServices = {
      async request(url, credential, sent) {
        // stopped in a later turn, as other members' sources may still be starting in this one
        if (ground.fenced()) return Promise.reject(new FencedError()).catch(stopIfFenced);
        requireMember(db(), member);
        return memberCredentials.request(who, url, credential, sent);
      },
      whyNotPost: (credential, url) => memberCredentials.whyNotPost(who, credential, url),
      credentialState: (credential) => JSON.stringify(memberCredentials.find(who, credential)),
      readDoc: (doc) => commits.readDoc(member, doc),
      resumed,
    };
    return runMemberSources(cells, timers, services);
  }

  const checkCredentials = credentialChecker(db, { credentials: memberCredentials, mutate, isStopped });
  commits.onChange(updateMembers);
  commits.onChange(checkCredentials);
  updateMembers(true);
  checkCredentials();

  function stop() {
    run.stopped = true;
    commits.stop();
    for (const stopSources of running.values()) stopSources();
    running.clear();
  }
  return run;
}

/** Each member who isn't an agent, and whether they have any source. */
const membersAndSources = (db: Database) =>
  new Map(
    db
      .query<{ id: number; hasSources: number }, []>(
        `select id, exists (select 1 from catboat_cell c where c.member = m.id and c.path glob 'sources/*') hasSources
         from member m where not agent`,
      )
      .all()
      .map(({ id, hasSources }) => [id, hasSources > 0]),
  );

function requireMember(on: Database, member: number) {
  if (!on.query(`select 1 from member where id = ?`).get(member)) throw new Error("its member was taken away");
}
