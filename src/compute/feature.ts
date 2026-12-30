// What compute adds to an app that asks for it (`compute`): each member's cells, in the docs `cells` and `credentials`, and `needs`
// where the app has assemblies; formulas, worked out inside each write that reaches them; and each member's sources, run by the
// server. For a page it has the elements in `cell-cards/`, `sources/` and `needs/`. PostgreSQL's is in `compute.pg.ts`.
import type { Database } from "bun:sqlite";

import type { AppFeature } from "../core/feature.ts";
import type { Catboat } from "../core/loop.ts";
import type { Migrations, SQL } from "../core/store.ts";
import { besides, compute, type ComputeOptions } from "./compute.ts";

type Start = { db: Database; sql: SQL; migrations: Migrations; asked: { compute?: boolean | ComputeOptions } };

export const computeFeature = {
  name: "compute",
  make({ db, sql, migrations, asked }) {
    if (!asked.compute) return undefined;
    const beside = besides(db, sql, migrations, asked.compute);
    return {
      sql: beside.sql,
      /** Whether compute started, as an app may have a doc of its own in its place. It is known once all the SQL has run. */
      on: () => !!beside.compute,
      serve: (s: Catboat) => void (beside.compute && compute(s, beside.compute)),
    };
  },
} satisfies AppFeature<"compute", Start, unknown>;
