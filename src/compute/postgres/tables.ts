// Compute's tables on PostgreSQL, and which of them each server keeps a copy of.
import type { TransactionSQL } from "bun";

import rulesSql from "../compute.pg.rules.sql" with { type: "text" };
import tablesSql from "../compute.pg.tables.sql" with { type: "text" };
import needsSql from "../needs/needs.pg.sql" with { type: "text" };

/** What a server has a copy of: what compute keeps, and who the members are. Each table is said with the columns that say
 * whose a row is, and its name. */
export const COPIED = {
  member: ["id"],
  catboat_cell: ["member", "path"],
  catboat_source_set: ["member", "source"],
  catboat_post: ["member", "source"],
  catboat_credential_posts: ["member", "credential"],
  catboat_bag_due: ["member", "source"],
  catboat_compute_credential: ["who", "name"],
} as const;
export type Copied = keyof typeof COPIED;
export const TABLES = Object.entries(COPIED) as [Copied, readonly string[]][];
/** Which row, `t`, of a table's is the one `by` says, by its `owner` and `name`. */
export const isRow = ([owner, name]: readonly string[], by: string) =>
  `t.${owner} = ${by}.owner::${owner === "who" ? "text" : "integer"}${name ? ` and t.${name} = ${by}.name` : ""}`;

export const holdsAssemblies = async (tx: TransactionSQL) =>
  ((await tx`select 1 where to_regclass('catboat_assembly_live') is not null`) as unknown[]).length > 0;

/** Told what it changes of the cells is worked out already, `tx` marks none of them to be worked out. */
export const workedOut = (tx: TransactionSQL, is: boolean) =>
  tx`select set_config('catboat.computed', ${is ? "1" : ""}, true)`;

/** Compute's tables, made where they aren't, and each change of those a server copies numbered. */
export async function computeTablesPg(tx: TransactionSQL) {
  await tx.unsafe(tablesSql);
  await tx.unsafe(
    TABLES.map(
      ([tbl, keys]) => `create or replace trigger catboat_change_turn before insert or update or delete on ${tbl}
          for each statement execute function catboat_compute_turn();
        create or replace trigger catboat_change after insert or update or delete on ${tbl}
          for each row execute function catboat_compute_logged(${keys.map((key) => `'${key}'`).join(", ")});`,
    ).join("\n"),
  );
}

/** Compute's docs and rules, run after the app's SQL, with its tables made where they aren't; and, where the store holds
 * assemblies, what they need of each member's compute. */
export async function computeSqlPg(tx: TransactionSQL) {
  await computeTablesPg(tx);
  return [rulesSql, ...((await holdsAssemblies(tx)) ? [needsSql] : [])].join("\n;\n");
}
