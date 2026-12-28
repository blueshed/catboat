// A member's cells as they are named and kept: what a name may be, where a reference to one points, and its row.
//
//   price, cart/total      a cell's name, among its member's own
//   ~/price                the same from the root: "my price", whoever reads it
//   /3/eggs                member 3's `eggs`
//   /*/eggs                everyone's `eggs`, of those who share it with the reader
import type { Database } from "bun:sqlite";

import type { Json } from "./shinko/formula.ts";

/** The most a cell holds, as JSON in bytes, and so the most that is read of an answer. A trigger can't read it from here, so
 * `compute.sql` and `postgres/compute.pg.rules.sql` write the number too. */
export const MAX_VALUE = 5 << 20;

/** What a cell's name is, in words, and as a pattern. The `cells` doc holds a name written to it to the same in SQL, whoever
 * writes it. This is for a name that a source or a needs file gives, before there is such a cell. A test holds the pattern
 * and both databases' rules to the same names. */
export const CELL_NAME_WORDS = "a path of words, as price or cart/total: no ~, *, { or }, and no part empty or a dot";
export const CELL_NAME = /^(?! )(?!(.*\/)?\.\.?(\/|$))[^~*{}/\0]+(\/[^~*{}/\0]+)*(?<! )$/s;

/** A path from a root, as any of the last three above. It captures whose (nothing for `~`), and the path below. */
export const ROOTED_PATH = /^(?:~|\/(\d+|\*))\/(.+)$/s;

/** Where a cell is: whose it is, and its name. */
export type CellAddress = { member: number; path: string };
export const keyOf = ({ member, path }: CellAddress) => `${member}/${path}`;

/** A cell as the store keeps it. `error` is why its own formula or source fails; `trouble`, why its value is out of date
 * though nothing is wrong with the cell itself. */
export type CellRow = CellAddress & {
  value: string | null;
  formula: string | null;
  shared: string;
  error: string | null;
  trouble: string | null;
};

/** The cell at a member's `path`, if there is one. */
export const rowOf = (db: Database, member: number, path: string) =>
  db.query<CellRow, [number, string]>(`select * from catboat_cell where member = ? and path = ?`).get(member, path);

export const parsed = (value: string | null): Json => (value === null ? undefined : (JSON.parse(value) as Json));

/** Where a reference points, in a formula that `owner` keeps in the cell at `at`: a path of one member's, or of everyone's
 * (`*`). One that isn't from a root is beside that cell, as in a folder; one that climbs past the top points nowhere. */
export function resolve(owner: number, at: string, ref: string): { member: number | "*"; path: string } | undefined {
  const [, whose, path] = ROOTED_PATH.exec(ref) ?? [];
  if (path) return { member: whose === undefined ? owner : whose === "*" ? "*" : Number(whose), path };
  const parts = at.split("/").slice(0, -1);
  for (const part of ref.split("/")) {
    if (part === "..") {
      if (!parts.length) return undefined;
      parts.pop();
    } else if (part !== "." && part) parts.push(part);
  }
  return parts.length ? { member: owner, path: parts.join("/") } : undefined;
}

/** Whether one path is the other, or is below it: a change to either changes what a reader of the other sees. */
export const overlaps = (a: string, b: string) => `${a}/`.startsWith(`${b}/`) || `${b}/`.startsWith(`${a}/`);

/** A path and each one above it, as a JSON list that a query reads: `a/b` gives `["a", "a/b"]`. */
export const pathAndParents = (path: string) =>
  JSON.stringify(path.split("/").map((_, n, parts) => parts.slice(0, n + 1).join("/")));

/** The name of the cell that a source feeds, from the path its entry gives: `~/now` is `now`. */
export const cellFedBy = (into: string) => into.slice(2);
