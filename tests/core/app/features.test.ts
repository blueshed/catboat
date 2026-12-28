// The order that an app's features are made and served in, whichever database it is on: `makeFeatures`, given features that
// only say who they are.
import { expect, test } from "bun:test";

import { makeFeatures } from "../../../src/app/features.ts";
import { folder } from "../../../src/features/files/files.ts";

test("each feature is made round the SQL of those before it, and served in that order, but assemblies last", () => {
  const named = (name: string) => (sql: string) => ({ name, sql: `${name}(${sql})` });
  const { sql, served } = makeFeatures(
    "app",
    { assemblies: true, compute: true, trail: true, undo: true, files: folder("nowhere"), mcp: true },
    {
      assemblies: (sql) => ({ ...named("assemblies")(sql), preview: () => undefined }),
      told: "",
      compute: (sql) => ({ ...named("compute")(sql), on: () => true }),
      trail: named("trail"),
      undo: named("undo"),
      files: named("files"),
      paths: () => undefined,
    },
  );
  expect(sql).toBe("files(undo(trail(compute(assemblies(app)))))");
  // the door is made here, not by a database, so it has no name. Assemblies try what waits as soon as they are served, so
  // what any other feature refuses has to be refused before them
  const names = served.map((feature) => ("name" in feature ? feature.name : "door"));
  expect(names).toEqual(["compute", "trail", "undo", "files", "door", "assemblies"]);
});
