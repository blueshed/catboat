// What the trail adds to an app that asks for it (`trail`): the doc `trail`, which says who did what; a record of each write, kept
// in the write's own transaction; and, for a page, the element `<a-write>` (`catboat/a-write`). PostgreSQL's is in `trail.pg.ts`.
import type { Database } from "bun:sqlite";

import { type AppFeature, optionsOf } from "../core/feature.ts";
import type { SQL } from "../core/store.ts";
import { trail, type TrailOptions } from "./trail.ts";

type Start = { db: Database; sql: SQL; asked: { trail?: boolean | TrailOptions } };

export const trailFeature = {
  name: "trail",
  make: ({ db, sql, asked }) => (asked.trail ? trail(db, sql, optionsOf(asked.trail)) : undefined),
} satisfies AppFeature<"trail", Start, unknown>;
