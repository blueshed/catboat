// What an app can import is a promise: a name that goes, or is declared another way, breaks an app that has it. `exports.txt`
// is what is promised now. Where this fails, either the change is undone, or it is a breaking one (`docs/spec.md`, The
// rule) or adds something new: then `bun run exports` writes the file again, and its difference is what the CHANGELOG says.
import { expect, test } from "bun:test";

import { given, KEPT } from "./exports.ts";

test("every name an app can import is there, declared as it was (bun run exports)", async () => {
  expect(await given()).toBe(await Bun.file(KEPT).text());
}, 60_000);
