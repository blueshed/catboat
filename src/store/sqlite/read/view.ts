// The view a doc is read and written through.
import type { Database } from "bun:sqlite";

import { viewOf } from "../../store.ts";

/** What a doc's view is called. */
export const DOC_VIEW = /^doc_[a-z][a-z0-9_]*$/;

/** The view name for `doc` if a `doc_*` view exists in `db`, else `null`. */
export function viewIn(db: Database, doc: string) {
  const view = viewOf(doc);
  const there =
    DOC_VIEW.test(view) && db.query(`select 1 from sqlite_master where type = 'view' and name = ?`).get(view);
  return there ? view : null;
}

/** Whether the store has a table or a view of this name, whether or not it can be read. */
export const isThere = (db: Database, name: string) =>
  db.query(`select 1 from sqlite_master where type in ('table', 'view') and name = ?`).get(name) != null;
