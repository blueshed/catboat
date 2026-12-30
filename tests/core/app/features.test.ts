// The features that an app may ask for, in the one order that they are made in. `makeFeatures` has tests of its own
// (`tests/core/core/make-features.test.ts`).
import { expect, test } from "bun:test";

import { FEATURES } from "../../../src/app/features.ts";

test("the features are made in this order, and assemblies are served last", () => {
  expect(FEATURES.map(({ name }) => name)).toEqual(["assemblies", "compute", "trail", "undo", "files", "mcp"]);
  // assemblies try what waits as soon as they are served, so what any other feature refuses has to be refused before them
  expect(FEATURES.flatMap((one) => ("isServedLast" in one ? one.name : []))).toEqual(["assemblies"]);
});
