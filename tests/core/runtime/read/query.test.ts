// A doc read from its view, alone, as an approval makes the view again meanwhile.
import { expect, test } from "bun:test";

import { createReader } from "../../../../src/runtime/read/query.ts";
import { docKey, type DocViewPart, type StoreHooks } from "../../../../src/store/store.ts";
import { ANSWERS, fake } from "../fake.ts";

const part = (sql: string) => ({ sql, sort: false }) as unknown as DocViewPart;
const said = (key: number) => JSON.stringify([["an-item", key, "{}"]]);

test.each(ANSWERS)("a doc is read by the parts that its view has as it is read, answered %s", async (answers) => {
  // the view has two parts as each reading begins, and other parts once it has been asked
  for (const [then, texts] of [
    [["one"], [said(1)]],
    [
      ["one", "two", "three"],
      [said(1), said(2), said(3)],
    ],
    [[], []],
  ] as [string[], string[]][]) {
    let parts = ["one", "two"].map(part);
    const says: Partial<StoreHooks> = {
      partsOf: async () => parts,
      async ask(_view, which) {
        const isAsStarted = parts.length === 2;
        parts = then.map(part);
        if (isAsStarted && then.length === 1) throw new Error("there is no such part");
        return new Map([[docKey(1, "list"), new Map(which.map((i) => [i, texts[i] ?? "[]"]))]]);
      },
    };
    const { top } = await createReader(fake(answers, says)).readDoc(1, "list");
    expect(top.map(({ key }) => key)).toEqual(texts.map((_, i) => i + 1));
  }
  // and what fails of a view that is as it was is thrown
  const broken = { partsOf: async () => [part("one")], ask: () => Promise.reject(new Error("no such column")) };
  await expect(createReader(fake(answers, broken)).readDoc(1, "list")).rejects.toThrow("no such column");
});
