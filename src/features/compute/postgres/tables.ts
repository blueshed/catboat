// Compute's tables on PostgreSQL, and which of them each server keeps a copy of.
import type { TransactionSQL } from "bun";

import needsSql from "../needs/needs.pg.sql" with { type: "text" };
import rulesSql from "./compute.pg.rules.sql" with { type: "text" };
import tablesSql from "./compute.pg.tables.sql" with { type: "text" };

/** The tables that a server copies: what compute keeps, and who the members are. Each is given with its key: the column that
 * says whose a row is (`owner` in the log of changes), and the one that names it among theirs (`name`), if it has one. */
export const COPIED_TABLES = {
  member: ["id"],
  catboat_cell: ["member", "path"],
  catboat_source_set: ["member", "source"],
  catboat_post: ["member", "source"],
  catboat_credential_posts: ["member", "credential"],
  catboat_bag_due: ["member", "source"],
  catboat_compute_credential: ["who", "name"],
} as const;
export type CopiedTable = keyof typeof COPIED_TABLES;
export const COPIED_TABLE_KEYS = Object.entries(COPIED_TABLES) as [CopiedTable, readonly string[]][];

/** SQL for whether a table's row, `t`, is the one that `by` gives by `owner` and `name`. */
export const matchesRow = ([owner, name]: readonly string[], by: string) =>
  `t.${owner} = ${by}.owner::${owner === "who" ? "text" : "integer"}${name ? ` and t.${name} = ${by}.name` : ""}`;

export const holdsAssemblies = async (tx: TransactionSQL) =>
  ((await tx`select 1 where to_regclass('catboat_assembly_live') is not null`) as unknown[]).length > 0;

/** Say whether the cells `tx` changes from here on are worked out already. While they are, changing one marks nothing. */
export const setWorkedOut = (tx: TransactionSQL, isWorkedOut: boolean) =>
  tx`select set_config('catboat.computed', ${isWorkedOut ? "1" : ""}, true)`;

/** Make compute's tables where they aren't, with what numbers each change to those that a server copies. */
export async function computeTablesPg(tx: TransactionSQL) {
  await tx.unsafe(tablesSql);
  await tx.unsafe(
    COPIED_TABLE_KEYS.map(
      ([table, key]) => `create or replace trigger catboat_change_turn before insert or update or delete on ${table}
          for each statement execute function catboat_compute_turn();
        create or replace trigger catboat_change after insert or update or delete on ${table}
          for each row execute function catboat_compute_logged(${key.map((column) => `'${column}'`).join(", ")});`,
    ).join("\n"),
  );
}

/** Compute's docs and rules, to run after the app's SQL, and, where the store holds assemblies, the `needs` doc. Makes the
 * tables they stand on. */
export async function computeSqlPg(tx: TransactionSQL) {
  await computeTablesPg(tx);
  return [rulesSql, ...((await holdsAssemblies(tx)) ? [needsSql] : [])].join("\n;\n");
}
