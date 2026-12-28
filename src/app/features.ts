// Every feature an app can have, in the one order that they are made in, on either database. Each is made from the SQL there is so
// far, and gives it back with its own around it (`Feature`, in `src/runtime/feature.ts`):
//
//   assemblies   first, as what is live of them is the app's own SQL, and all the rest is to work on their docs too
//   compute      next, as the trail and undo keep what is written to its docs
//   trail, undo  then, as they come after every doc there is
//   files        no view of theirs
//   door         no SQL. It is given what the others have
//
// They are served in that order too, so that compute is before undo, which is then to keep what a write's formulas became. But
// assemblies are served last: they begin to try what waits, which a start that another feature refuses is to leave alone.
//
// Members aren't one of them: they run it all, between their own views, which it may read, and their rules.
// `docs/contracts.md` says why it is so, and what was rejected.
import type { ComputeOptions } from "../features/compute/compute.ts";
import { type Briefing, briefing, mcp, type Preview } from "../features/door/mcp.ts";
import type { FilesOptions, Store } from "../features/files/files.ts";
import type { TrailOptions } from "../features/history/trail/trail.ts";
import type { UndoOptions } from "../features/history/undo/undo.ts";
import type { Feature } from "../runtime/feature.ts";
import type { Catboat } from "../runtime/loop.ts";
import type { AppOptions } from "./parts.ts";

/** How a database makes each, from the SQL so far and what the app asked. `Trail` and `Undo` are what that database's answer, as
 * `app()` gives them to the app. */
type Makers<Sql, On, Trail, Undo> = {
  assemblies(sql: Sql, hasCompute: () => boolean): Feature<Sql, On> & { preview: Preview };
  /** What an agent is told of assemblies, where the app has nothing of its own to say. */
  told: Exclude<Briefing, true>;
  /** `on` is whether compute started, as an app may have a doc of its own in its place. It is known once all the SQL has run. */
  compute(sql: Sql, options: ComputeOptions): Feature<Sql, On> & { on: () => boolean };
  trail(sql: Sql, options: TrailOptions): Trail;
  undo(sql: Sql, options: UndoOptions): Undo;
  files(sql: Sql, store: Store, options: FilesOptions): Feature<Sql, On>;
  /** Where an agent keeps and reads files. */
  paths(s: Catboat): Parameters<typeof mcp>[2];
};

const optionsOf = <T>(asked: true | T) => (asked === true ? ({} as T) : asked);

/** Make the features that an app asks for. `sql` is then the app's with all of theirs around it, and `served`
 * is each in the order to serve them. */
export function makeFeatures<Sql, On, Trail extends Feature<Sql, On>, Undo extends Feature<Sql, On>>(
  appSql: Sql,
  asked: Pick<AppOptions, "compute" | "trail" | "undo" | "files" | "mcp"> & { assemblies?: boolean | object },
  make: Makers<NoInfer<Sql>, On, Trail, Undo>,
) {
  let sql = appSql;
  /** Take the SQL so far from a feature, for the next. */
  function wrap<F extends Feature<Sql, On>>(feature: F) {
    sql = feature.sql ?? sql;
    return feature;
  }

  /** Asked only of an app that is being served, as what an app's SQL has isn't known before. */
  const hasCompute = () => !!compute?.on();
  const assemblies = asked.assemblies ? wrap(make.assemblies(sql, hasCompute)) : undefined;
  const compute = asked.compute ? wrap(make.compute(sql, optionsOf(asked.compute))) : undefined;
  const trail = asked.trail ? wrap(make.trail(sql, optionsOf(asked.trail))) : undefined;
  const undo = asked.undo ? wrap(make.undo(sql, optionsOf(asked.undo))) : undefined;
  const kept = asked.files && ("file" in asked.files ? { store: asked.files } : asked.files);
  const files = kept ? wrap(make.files(sql, kept.store, kept)) : undefined;
  const { mcp: instructions } = asked;
  const door: Feature<Sql, On> | undefined = instructions
    ? {
        serve(s) {
          const told = briefing(instructions === true && assemblies ? make.told : instructions, hasCompute());
          const paths = kept ? make.paths(s) : undefined;
          return { "/mcp/:token": mcp(s, told, paths, kept?.store, assemblies?.preview, hasCompute()) };
        },
      }
    : undefined;
  const served = [compute, trail, undo, files, door, assemblies].filter((feature) => feature !== undefined);

  /** What a start answers of its features. `compute` is whether it is on: it may be off though the app asked for it, where an
   * assembly has a doc by one of its names. */
  const given = () => ({ compute: hasCompute(), ...(trail && { trail }), ...(undo && { undo }) });
  return { sql, served, given };
}
