// A member's cells as they are named and kept: what a name may be, where a reference to one points, and its row.
//
//   price, cart/total      a cell's name, among its member's own
//   ~/price                the same from the root: "my price", whoever reads it
//   /3/eggs                member 3's `eggs`
//   /*/eggs                everyone's `eggs`, of those who share it with the reader
import type { Database } from "bun:sqlite";

import type { HostFunction, Json } from "./formula.ts";

/** The most a cell holds, as JSON in bytes, and so the most that is read of an answer. A trigger can't read it from here, so
 * `compute/compute.sql` and `compute/compute.pg.rules.sql` write the number too. */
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

// What a formula may call beside shinko's own language.

/** `time(at)` is a time in milliseconds since 1970, so that a deadline or an age can be worked out. `json(value)` is a value
 * as JSON text, so that what a post asks can hold a cell. */
export const FUNCTIONS: Record<string, HostFunction> = {
  time: ([at]) => {
    const ms = typeof at === "string" ? readTime(at) : undefined;
    if (ms === undefined)
      throw new Error(
        `time reads an ISO time that says its zone, as 2026-12-21T09:00:00Z, or a day, not ${JSON.stringify(at)}`,
      );
    return ms;
  },
  json: ([value]) => (value === undefined ? undefined : JSON.stringify(value)),
};

/** An ISO time with its zone, or a day alone, which is a day in UTC: every server reads either the same. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/;

function readTime(at: string): number | undefined {
  if (!ISO_TIME.test(at)) return undefined;
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) return undefined;
  // Date.parse reads a day that no calendar has (2026-02-31) as one in the next month: written back, it differs
  const written = new Date(ms + zoneOffset(at)).toISOString();
  return written.slice(0, 10) === at.slice(0, 10) ? ms : undefined;
}

/** How far ahead of UTC a time says it is, in milliseconds. */
function zoneOffset(at: string) {
  const zone = /([+-])(\d{2}):(\d{2})$/.exec(at);
  if (!zone) return 0;
  const minutes = Number(zone[2]) * 60 + Number(zone[3]);
  return (zone[1] === "-" ? -1 : 1) * minutes * 60_000;
}

// The order to work formulas out in: what one reads before it.

/** Groups the formulas in `keys` so that each comes after all that it reads. A group is one formula, or several that read
 * each other in a circle, which no order can put right. `readers` gives the formulas that read each one.
 *
 * This is Tarjan's algorithm for strongly connected components. It keeps its own stack of steps rather than calling itself,
 * so that a chain of thousands of formulas fits. */
export function inReadingOrder(keys: Iterable<string>, readers: Map<string, string[]>): string[][] {
  /** When each formula was first reached, by count. */
  const order = new Map<string, number>();
  /** The earliest formula still open that each one leads back to. */
  const earliest = new Map<string, number>();
  /** The formulas reached and in no group yet. */
  const open: string[] = [];
  const isOpen = new Set<string>();
  const groups: string[][] = [];

  const lower = (key: string, to: number) => earliest.set(key, Math.min(earliest.get(key)!, to));
  const reach = (key: string) => {
    order.set(key, order.size);
    earliest.set(key, order.get(key)!);
    open.push(key);
    isOpen.add(key);
    return { key, next: 0 };
  };
  const closeGroup = (first: string) => {
    const group = open.splice(open.lastIndexOf(first)).reverse();
    for (const key of group) isOpen.delete(key);
    groups.push(group);
  };

  for (const root of keys) {
    if (order.has(root)) continue;
    const steps = [reach(root)];
    while (steps.length) {
      const step = steps.at(-1)!;
      const { key } = step;
      const reader = readers.get(key)![step.next++];
      if (reader !== undefined) {
        if (!order.has(reader)) steps.push(reach(reader));
        else if (isOpen.has(reader)) lower(key, order.get(reader)!);
        continue;
      }
      steps.pop();
      const before = steps.at(-1);
      if (before) lower(before.key, earliest.get(key)!);
      if (earliest.get(key) === order.get(key)) closeGroup(key);
    }
  }
  // a group closes only after all that read it have, so the order wanted is the other way round
  return groups.reverse();
}
