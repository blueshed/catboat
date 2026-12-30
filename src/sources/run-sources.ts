// Runs each member's sources from when the server starts, whether or not a page is open, and checks their credentials.
import type { Database } from "bun:sqlite";

import type { Ground, SourceServices } from "../cells/source-entry.ts";
import { FencedError } from "../core/write.ts";
import { credentialChecker, credentials } from "./credentials.ts";
import { TIMERS, type Timers } from "./kinds.ts";
import { followCommits, memberCells, trackChainDepth } from "./member-cells.ts";
import { NET, type Net } from "./safe-fetch.ts";
import { runMemberSources } from "./sources.ts";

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

// Puts the writes that are asked for at once in one commit, as each commit is an upload on a snapshot store.

type Write = { work: (on: Database) => void; resolve: () => void; reject: (why: unknown) => void };

/** Gives what does a piece of work in the next commit (`mutate`), along with all else asked for by then. Work that throws is
 * refused alone: the rest is done again without it, so nobody hears of what it wrote. Once compute has stopped, all is
 * refused. */
export function batchWrites(mutate: Ground["mutate"], isStopped: () => boolean) {
  let asked: Write[] = [];

  async function commit() {
    let writes = asked;
    asked = [];
    while (writes.length) {
      const refusal = await tryTogether(writes);
      if (!refusal) return writes.forEach(({ resolve }) => resolve());
      const { refused, why } = refusal;
      for (const { reject } of refused) reject(why);
      writes = writes.filter((write) => !refused.includes(write));
    }
  }

  /** Do all these writes in one commit. Where it fails, gives those to refuse: the one that threw, or, where the commit
   * itself failed, all of them. */
  async function tryTogether(writes: Write[]): Promise<{ refused: Write[]; why: unknown } | undefined> {
    let current: Write | undefined;
    try {
      if (isStopped()) throw new Error("compute has stopped");
      await mutate((on) => {
        for (current of writes) current.work(on);
        current = undefined;
      });
      return undefined;
    } catch (why) {
      return { refused: current ? [current] : writes, why };
    }
  }

  return (work: Write["work"]) => {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    if (!asked.length) setTimeout(() => void commit());
    asked.push({ work, resolve, reject });
    return promise;
  };
}
