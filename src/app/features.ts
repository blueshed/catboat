// Every feature an app can have, in the one order that they are made and served in, on either database. Each is made from the SQL
// there is so far, and gives it back with its own around it (`Feature`, in `src/runtime/feature.ts`):
//
//   assemblies   first, as what is live of them is the app's own SQL, and all the rest is to work on their docs too
//   compute      next, as the trail and undo keep what is written to its docs. It is served before undo, which is then to keep
//                what a write's formulas became, too
//   trail, undo  then, as they come after every doc there is
//   files        no view of theirs, so anywhere before the door
//   door         last, as it is given what the others have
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

/** How a database makes each, from the SQL so far and what the app asked. */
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

/** Make the features that an app asks for. `sql` is then the app's with all of theirs around it, and `all` is what to serve. */
export function makeFeatures<Sql, On, Trail extends Feature<Sql, On>, Undo extends Feature<Sql, On>>(
  appSql: Sql,
  asked: Pick<AppOptions, "compute" | "trail" | "undo" | "files" | "mcp"> & { assemblies?: boolean | object },
  make: Makers<NoInfer<Sql>, On, Trail, Undo>,
) {
  const all: Feature<Sql, On>[] = [];
  let sql = appSql;
  /** Put a feature after those there are. */
  function add<F extends Feature<Sql, On>>(feature: F) {
    all.push(feature);
    sql = feature.sql ?? sql;
    return feature;
  }

  const hasCompute = () => !!compute?.on();
  const assemblies = asked.assemblies ? add(make.assemblies(sql, hasCompute)) : undefined;
  const compute = asked.compute ? add(make.compute(sql, optionsOf(asked.compute))) : undefined;
  const trail = asked.trail ? add(make.trail(sql, optionsOf(asked.trail))) : undefined;
  const undo = asked.undo ? add(make.undo(sql, optionsOf(asked.undo))) : undefined;
  const files = asked.files && ("file" in asked.files ? { store: asked.files } : asked.files);
  if (files) add(make.files(sql, files.store, files));
  const { mcp: instructions } = asked;
  if (instructions)
    add({
      serve(s: Catboat) {
        const told = briefing(instructions === true && assemblies ? make.told : instructions, hasCompute());
        const paths = files ? make.paths(s) : undefined;
        return { "/mcp/:token": mcp(s, told, paths, files?.store, assemblies?.preview, hasCompute()) };
      },
    });
  /** What a start answers of its features. `compute` is whether it is on: it may be off though the app asked for it, where an
   * assembly has a doc by one of its names. */
  const given = () => ({ compute: hasCompute(), ...(trail && { trail }), ...(undo && { undo }) });
  return { sql, all, given };
}
