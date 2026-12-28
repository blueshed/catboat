// Each doc of catboat's own is in `src/features/history/catboat-docs.ts`, which says what the trail and undo leave out, and each
// table in `src/building/schema/catboat-tables.ts`, which says what a copy does: one added and not said there would be kept where it shouldn't be, and nothing would say so.
import { expect, test } from "bun:test";

import { IN_A_COPY } from "../../src/building/schema/catboat-tables.ts";
import { OWN_DOCS } from "../../src/features/history/catboat-docs.ts";

/** What `made` finds in all the SQL of `src/`, in its own files and in its code, but for `not`. */
async function named(made: RegExp, not: string[] = []) {
  const found = new Set<string>();
  const src = `${import.meta.dir}/../../src`;
  for await (const file of new Bun.Glob("**/*.{sql,ts}").scan(src))
    for (const [, name] of (await Bun.file(`${src}/${file}`).text()).matchAll(made)) found.add(name!);
  return [...found].filter((name) => !not.includes(name)).sort();
}

test("each doc of catboat's own says what is hidden of it, and whether it is undone", async () => {
  // `cells` and the rest are views `doc_<name>`
  expect(await named(/create (?:or replace )?view (?:if not exists )?doc_([a-z_]+)/g)).toEqual(
    Object.keys(OWN_DOCS).sort(),
  );
});

test("each table of catboat's own says whether a copy has its rows", async () => {
  // `catboat_member` is `member`, for as long as it is being made again
  const tables = await named(/create table (?:if not exists )?(catboat_[a-z_]+)/g, ["catboat_member"]);
  expect(tables).toEqual(Object.keys(IN_A_COPY).sort());
});
