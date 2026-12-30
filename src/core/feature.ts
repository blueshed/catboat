// What a feature is (`docs/contracts.md`), how the ones an app asks for are made, and what a feature uses beside the loop's own
// hooks: a way to join each copy of the app too, and work done every hour while the app is up.
import type { Catboat } from "./loop.ts";
import type { MaybePromise, Who } from "./store.ts";
import { logged } from "./write.ts";

/** An agent at the door. `who` is the agent itself, as its link says and docs know it (`agent/2`): the number of the member it works for
 * is `member`, in the view `asks`. `origin` is the address it knows this server by. */
export type Agent = { who: Who; link: string; origin: string };

/** A tool that a feature gives an app's agents, beside those that read and write docs. It is for the live app: a Preview has none. */
export type AgentTool = {
  name: string;
  description: string;
  /** What it takes and what it answers, each a field's name and its JSON Schema. It needs all that it takes, and is given a null as one.
   * It takes no `trial`, by which an agent names a Preview. */
  takes: Record<string, object>;
  answers: Record<string, object>;
  /** Hints to an agent, as MCP names them: whether the tool only reads, say. */
  annotations: object;
  /** Use it for an agent, and answer the fields said in `answers`. The tool is to have the reach of the agent's member and no more: it
   * reads by `s.read(who, …)`, and writes by `s.write(who, write, undefined, link)`, which refuses a link that was replaced. */
  use: (agent: Agent, args: Record<string, unknown>) => MaybePromise<Record<string, unknown>>;
};

/** What a feature answers, made from the app's SQL and that of the features before it. */
export type Feature<Sql, Store> = {
  /** That SQL with the feature's own around it. It is run at each start, at each approval, and on each copy. */
  sql?: Sql;
  /** Join the live app, by the loop's hooks, and answer the feature's routes if it has any. `store` is the app's. */
  serve?(s: Catboat, store: Store): MaybePromise<object | void>;
  /** The tools that it gives an agent, where the app has the door. No two of an app's tools have one name. */
  tools?(s: Catboat): AgentTool[];
};

/** A feature that an app may ask for, as its folder's `feature.ts` says it. `make` answers it for one start, or `undefined` where
 * the app hasn't asked for it. */
export type AppFeature<Name extends string, Start, Made> = {
  name: Name;
  /** It is served after all the others, whatever its place in the list. */
  isServedLast?: true;
  make: (start: Start) => Made | undefined;
};

/** What the features of a list have made so far in a start, by name. */
export type MadeOf<List extends readonly AppFeature<string, never, unknown>[]> = {
  [One in List[number] as One["name"]]?: NonNullable<ReturnType<One["make"]>>;
};

/** What a feature is asked for with: its options, or `true` for none. */
export const optionsOf = <Options extends object>(asked: true | Options): Partial<Options> =>
  asked === true ? {} : asked;

/** Make the features of `list` that an app asks for, in the order of the list, each from the SQL of the app and of those before it.
 * `start` is what they are given beside that SQL and what is made so far. `sql` is then the app's with all of theirs around it,
 * and `served` is each in the order to serve them. */
export function makeFeatures<
  Sql,
  Store,
  Start extends object,
  const List extends readonly AppFeature<
    string,
    Start & { sql: NoInfer<Sql>; made: MadeOf<List> },
    Feature<NoInfer<Sql>, Store>
  >[],
>(list: List, appSql: Sql, start: Start) {
  const made: Record<string, Feature<Sql, Store>> = {};
  let sql = appSql;
  for (const { name, make } of list) {
    const feature = make({ ...start, sql, made: made as MadeOf<List> });
    if (!feature) continue;
    made[name] = feature;
    sql = feature.sql ?? sql;
  }
  const inOrder = [...list.filter((one) => !one.isServedLast), ...list.filter((one) => one.isServedLast)];
  const served = inOrder.flatMap(({ name }) => made[name] ?? []);
  return { sql, served, made: made as MadeOf<List> };
}

type Join = (copy: Catboat) => MaybePromise<void>;
const joins = new WeakMap<Catboat, Join[]>();

/** Have `join` done to each copy of the app `s`. A Preview runs the app on a copy of its store, and the app's formulas and undo
 * work there. Whoever makes the copy needn't know which features the app has: each says, as it joins the app. */
export const onCopy = (s: Catboat, join: Join) => void joins.set(s, [...(joins.get(s) ?? []), join]);

/** Have the features of the app `s` join a copy of it, in the order that they joined the app. */
export async function joinCopy(s: Catboat, copy: Catboat) {
  for (const join of joins.get(s) ?? []) await join(copy);
}

const HOUR = 60 * 60_000;

/** Do `work` now and every hour, until the app stops. Stopping waits for work that has begun. If it fails, the log says so,
 * calling it `what`, and it is tried again the next hour. */
export function hourly(s: Catboat, what: string, work: () => Promise<unknown>) {
  let running: Promise<unknown> | undefined;
  const run = () => {
    if (s.unavailable()) return;
    running = work().catch((e) => {
      // if another server has taken the store over, the work is that server's to do
      if (!s.unavailable()) logged(`${what} failed, to be tried again:`, e);
    });
  };
  run();
  const timer = setInterval(run, HOUR);
  timer.unref();
  s.onStop(async () => {
    clearInterval(timer);
    await running;
  });
}
