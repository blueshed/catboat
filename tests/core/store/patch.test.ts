// RFC 6902 JSON Patch (`src/store/patch.ts`), alone: what a patch may say, and what it makes of a thing's fields.
import { expect, test } from "bun:test";

import {
  applyPatch,
  deepEqual,
  diffPatch,
  escapePointer,
  guardedPatch,
  parsePointer,
  PatchError,
  validatePatch,
} from "../../../src/store/patch.ts";

test("catboat/patch unit: pointers, deepEqual, validatePatch, applyPatch, diffPatch, and guardedPatch", () => {
  expect(escapePointer("a/b~c")).toBe("a~1b~0c");
  expect(parsePointer("")).toEqual([]);
  expect(parsePointer("/a~1b/c~0d/0")).toEqual(["a/b", "c~d", "0"]);
  expect(() => parsePointer(123 as unknown as string)).toThrow("a patch path is a string");
  expect(() => parsePointer("no-slash")).toThrow("a patch path starts with /");
  expect(() => parsePointer("/bad~2escape")).toThrow("bad escape in patch path");
  for (const key of ["__proto__", "constructor", "prototype"])
    expect(() => parsePointer(`/${key}`)).toThrow("forbidden key");

  expect(deepEqual({ a: 1, b: [2, 3] }, { b: [2, 3], a: 1 })).toBe(true);
  expect(deepEqual({ a: 1 }, { a: 2 })).toBe(false);
  expect(deepEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
  expect(deepEqual([1, 2], [1, 3])).toBe(false);
  expect(deepEqual([1, 2], { 0: 1, 1: 2 })).toBe(false);
  expect(deepEqual(null, {})).toBe(false);

  expect(() => validatePatch("nope")).toThrow("an array of operations");
  expect(() => validatePatch([{ op: "bad", path: "/a" }])).toThrow("add, remove, replace, move, copy, or test");
  expect(() => validatePatch([{ op: "add", path: "/a" }])).toThrow("patch add needs a value");
  expect(() => validatePatch([{ op: "replace", path: "/a", value: undefined }])).toThrow("patch replace needs a value");
  expect(() => validatePatch([{ op: "test", path: "/a" }])).toThrow("patch test needs a value");
  expect(() => validatePatch([{ op: "move", from: "/a", path: "/a/child" }])).toThrow("inside its own path");
  expect(() => validatePatch([{ op: "copy", from: "bad", path: "/b" }])).toThrow("starts with /");
  expect(validatePatch([{ op: "remove", path: "/a" }])).toEqual([{ op: "remove", path: "/a" }]);

  // All 6 RFC 6902 operations on nested objects and arrays (leaving original untouched).
  const base = { a: 1, obj: { keep: true, drop: 2 }, arr: ["x", "y"] };
  const patched = applyPatch(base, [
    { op: "test", path: "/a", value: 1 },
    { op: "test", path: "", value: base },
    { op: "replace", path: "/a", value: null },
    { op: "remove", path: "/obj/drop" },
    { op: "add", path: "/obj/added", value: { ok: 1 } },
    { op: "add", path: "/arr/-", value: "z" },
    { op: "replace", path: "/arr/1", value: "Y" },
    { op: "copy", from: "/arr/0", path: "/arr/0" },
    { op: "move", from: "/arr/0", path: "/moved" },
    { op: "move", from: "/moved", path: "/moved" },
    { op: "remove", path: "/arr/2" },
    { op: "replace", path: "/arr", value: ["only"] },
  ]);
  expect(base).toEqual({ a: 1, obj: { keep: true, drop: 2 }, arr: ["x", "y"] });
  expect(patched).toEqual({ a: null, obj: { keep: true, added: { ok: 1 } }, arr: ["only"], moved: "x" });
  expect(applyPatch({ old: 1 }, [{ op: "add", path: "", value: { root: 2 } }])).toEqual({ root: 2 });
  expect(applyPatch({ old: 1 }, [{ op: "replace", path: "", value: { root: 3 } }])).toEqual({ root: 3 });

  // Error/refusal paths throw `PatchError`.
  expect(() => applyPatch({ a: 1 }, [{ op: "test", path: "/a", value: 2 }])).toThrow(PatchError);
  expect(() => applyPatch({ a: 1 }, [{ op: "test", path: "/missing", value: 1 }])).toThrow(
    "it changed since you read it",
  );
  expect(() => applyPatch({ arr: ["x"] }, [{ op: "test", path: "/arr/bad", value: "x" }])).toThrow(PatchError);
  expect(() => applyPatch({ arr: ["x"] }, [{ op: "test", path: "/arr/5", value: "x" }])).toThrow(PatchError);
  expect(() => applyPatch({ a: 1 }, [{ op: "add", path: "", value: [1, 2] }])).toThrow("patch root must be an object");
  expect(() => applyPatch({ a: 1 }, [{ op: "replace", path: "", value: "bad" }])).toThrow(
    "patch root must be an object",
  );
  expect(() => applyPatch({ a: 1 }, [{ op: "remove", path: "" }])).toThrow("cannot remove the root fields");
  expect(() => applyPatch({ a: 1 }, [{ op: "remove", path: "/nope" }])).toThrow("patch path does not exist");
  expect(() => applyPatch({ a: 1 }, [{ op: "replace", path: "/nope", value: 1 }])).toThrow("patch path does not exist");
  expect(() => applyPatch({ a: 1 }, [{ op: "add", path: "/nope/x", value: 1 }])).toThrow("parent does not exist");
  expect(() => applyPatch({ a: 1 }, [{ op: "add", path: "/a/x", value: 1 }])).toThrow("parent does not exist");
  expect(() => applyPatch({ arr: [1] }, [{ op: "replace", path: "/arr/bad", value: 2 }])).toThrow("bad array index");
  expect(() => applyPatch({ arr: [1] }, [{ op: "replace", path: "/arr/2", value: 2 }])).toThrow("out of bounds");
  expect(() => applyPatch({ arr: [{ x: 1 }] }, [{ op: "replace", path: "/arr/0/x", value: 2 }])).not.toThrow();
  expect(() => applyPatch({ a: 1 }, [{ op: "copy", from: "/missing", path: "/b" }])).toThrow(
    "source path does not exist",
  );
  expect(() => applyPatch({ a: 1 }, [{ op: "move", from: "/missing", path: "/b" }])).toThrow(
    "source path does not exist",
  );

  // diffPatch & guardedPatch compute minimal top-level diffs and precondition guards.
  expect(diffPatch({ a: 1, b: 2, c: 3 }, { a: 1, b: 20, d: 4 })).toEqual([
    { op: "remove", path: "/c" },
    { op: "replace", path: "/b", value: 20 },
    { op: "add", path: "/d", value: 4 },
  ]);
  expect(guardedPatch({ a: 1, b: 2, c: 3 }, { a: 1, b: 20, d: 4 })).toEqual([
    { op: "test", path: "/b", value: 2 },
    { op: "test", path: "/c", value: 3 },
    { op: "remove", path: "/c" },
    { op: "replace", path: "/b", value: 20 },
    { op: "add", path: "/d", value: 4 },
  ]);
});
