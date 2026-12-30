// Finds the view that a doc is read and written through.
import type { Database } from "bun:sqlite";

import { viewOf } from "../core/store.ts";

export const DOC_VIEW = /^doc_[a-z][a-z0-9_]*$/;

/** The name of a doc's view, or null if the store has no such view. */
export function viewIn(db: Database, doc: string) {
  const view = viewOf(doc);
  if (!DOC_VIEW.test(view)) return null;
  return db.query(`select 1 from sqlite_master where type = 'view' and name = ?`).get(view) ? view : null;
}

/** Whether the store has a table or a view of this name, even one that can't be read. */
export const isThere = (db: Database, name: string) =>
  db.query(`select 1 from sqlite_master where type in ('table', 'view') and name = ?`).get(name) != null;
