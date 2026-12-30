// What undo adds to an app that asks for it (`undo`): the doc `undo`, by which a member takes back what they or their agents
// changed; what undoes each write, kept in the write's own transaction; and, for a page, the element `<the-undo>`
// (`catboat/the-undo`). PostgreSQL's is in `undo.pg.ts`.
import type { Database } from "bun:sqlite";

import { type AppFeature, optionsOf } from "../core/feature.ts";
import type { SQL } from "../core/store.ts";
import { undo, type UndoOptions } from "./undo.ts";

type Start = { db: Database; sql: SQL; asked: { undo?: boolean | UndoOptions } };

export const undoFeature = {
  name: "undo",
  make: ({ db, sql, asked }) => (asked.undo ? undo(db, sql, optionsOf(asked.undo)) : undefined),
} satisfies AppFeature<"undo", Start, unknown>;
