// What assemblies add to an app that asks for them (`assemblies`), so that it grows while it runs: the docs `assemblies` and
// `code`; a trial of each assembly, a Preview of it for whoever looks, and its approval; the routes that a page reads the live code
// by; and, for a page, the element `<an-assembly>` (`catboat/an-assembly`). PostgreSQL's is in `assemblies.pg.ts`.
//
// They are served last: they begin at once to try what waits, which a start that another feature refuses is to leave alone.
import type { Database } from "bun:sqlite";

import type { Remake } from "../approval/copy.ts";
import type { AppFeature } from "../core/feature.ts";
import type { Catboat } from "../core/loop.ts";
import type { SQL } from "../core/store.ts";
import { assemblies } from "./assemblies.ts";

/** `remake` is asked for as assemblies are served, since members make it after every feature's SQL. */
type Start = { db: Database; sql: SQL; remake: () => Remake; asked: { assemblies?: boolean } };

export const assembliesFeature = {
  name: "assemblies",
  isServedLast: true,
  make({ db, sql, remake, asked }) {
    if (!asked.assemblies) return undefined;
    const made = assemblies(db, sql);
    return { ...made, told: assemblies.told, serve: (s: Catboat) => made.serve(s, remake()) };
  },
} satisfies AppFeature<"assemblies", Start, unknown>;
