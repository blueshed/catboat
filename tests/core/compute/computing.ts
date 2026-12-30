// People whose store works out their cells, for the tests of compute and of the layers above.
import { besides, compute, type ComputeOptions } from "../../../src/compute/compute.ts";
import type { Migrations, SQL } from "../../../src/core/store.ts";
import { storeAt } from "../people/household.ts";
import { keeping } from "../trail/keeping.ts";

type Computing = Omit<NonNullable<Parameters<typeof keeping>[1]>, "between"> & { compute?: ComputeOptions };

/** An app's SQL, or its migrations, with compute beside it. */
export function computing(sql: SQL | Migrations = "", { compute: runs = {}, ...options }: Computing = {}) {
  const db = options.db ?? storeAt();
  const [every, migrations] = typeof sql === "object" ? ["", sql] : [sql, {}];
  const beside = besides(db, every, migrations, runs);
  return keeping(beside.sql, { ...options, db, migrations, between: (s) => void compute(s, beside.compute) });
}
