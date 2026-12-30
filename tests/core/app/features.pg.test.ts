// The features of an app on PostgreSQL are SQLite's, in the same order.
import { expect } from "bun:test";

import { FEATURES } from "../../../src/app/features.ts";
import { onPostgres, pgTest } from "../../pg.ts";

const { sql, fresh } = onPostgres();

pgTest("PostgreSQL's list of features is SQLite's", async () => {
  // loaded here, as without PostgreSQL its code is to be loaded by no test
  const { FEATURES_PG } = await import("../../../src/app/features.pg.ts");
  const said = (list: readonly { name: string; isServedLast?: true }[]) =>
    list.map(({ name, isServedLast }) => [name, isServedLast]);
  expect(said(FEATURES_PG)).toEqual(said(FEATURES));
});

pgTest("where files are kept is asked once, as the app starts", async () => {
  const { postgresApp } = await import("../../../src/app/app.pg.ts");
  let asked = 0;
  const files = {
    get store() {
      asked++;
      return { file: () => ({}) } as never;
    },
  };
  const { stop } = await postgresApp(sql, "", { schema: fresh(), root: "foo", secret: "", files });
  await stop();
  expect(asked).toBe(1);
});
