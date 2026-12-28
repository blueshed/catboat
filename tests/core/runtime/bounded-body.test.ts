// A body read no further than it may be.
import { expect, test } from "bun:test";

import { readBounded } from "../../../src/runtime/bounded-body.ts";

const body = (...parts: string[]) => new Blob(parts).stream();

test("a body as long as it may be is read whole", async () => {
  expect(String(await readBounded(body("milk", "tea"), 7))).toBe("milktea");
  expect(String(await readBounded(body(), 0))).toBe("");
});

test("a longer one is given up as it passes that, and the rest never asked for", async () => {
  let asked = 0;
  let left = false;
  const endless = new ReadableStream<Uint8Array>({
    pull(on) {
      asked++;
      on.enqueue(new Uint8Array(4));
    },
    cancel() {
      left = true;
    },
  });
  expect(await readBounded(endless, 7)).toBeNull();
  expect(left).toBe(true);
  expect(asked).toBeLessThanOrEqual(3);
});
