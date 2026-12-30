// What a store's trail holds, for the tests of it.
import type { Database } from "bun:sqlite";

type Entry = {
  id: number;
  at: string;
  who: string;
  by: number | null;
  by_name: string | null;
  via: string | null;
  op: string;
  doc: string;
  kind: string;
  key: string | number | null;
  fields: string | null;
};

/** Every entry of the trail, the first first. */
export const entries = (db: Database) => db.query<Entry, []>(`select * from catboat_trail order by id`).all();
