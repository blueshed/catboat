// The publish, alone: what is new goes to the topic of each doc, and what fails leaves the docs to be told again.
import { expect, test } from "bun:test";

import { createReadings } from "../../../../src/runtime/read/parts.ts";
import type { Told } from "../../../../src/runtime/tell/compare.ts";
import { type OpenDoc } from "../../../../src/runtime/tell/open-doc.ts";
import { createPublisher } from "../../../../src/runtime/tell/publish.ts";
import { waitFor } from "../../../../src/store/in-write.ts";
import { docKey, type Moment } from "../../../../src/store/store.ts";
import { ANSWERS, fake } from "../fake.ts";

const doc = (who: number, name: string): OpenDoc => ({
  who,
  doc: name,
  view: `doc_${name}`,
  said: [],
  rev: "~was",
  stale: new Set(),
  pages: 1,
});
const told = (who: number, name: string): Told => ({ who, doc: name, kind: "a-thing", key: 1, fields: { n: 1 } });

function start(
  answers: (typeof ANSWERS)[number],
  ask: (docs: OpenDoc[]) => Told[],
  relay?: (t: Told) => void | Promise<void>,
  check: () => unknown = () => {},
) {
  const opened = new Map([doc(1, "list"), doc(2, "list")].map((o) => [docKey(o.who, o.doc), o]));
  const kept: OpenDoc[] = [];
  const docs = {
    byKey: opened,
    readings: createReadings(),
    *askAgain(_at: Moment, its: OpenDoc[]) {
      if (answers === "later") yield* waitFor(Bun.sleep(1));
      return ask(its).map((one) => {
        const o = its.find(({ who }) => who === one.who)!;
        return { o, told: [one], keep: () => void kept.push(o) };
      });
    },
  };
  const pages = {
    maySomeBeShut: () => false,
    askAfterAll: () => () => waitFor(() => void check()),
  };
  const on = fake(answers, { partsOf: async () => [], ask: async () => new Map() });
  const publisher = createPublisher(on, docs, pages, relay);
  const sent: [string, unknown][] = [];
  publisher.setServer({ publish: (topic: string, text: string) => sent.push([topic, JSON.parse(text)]) });
  return { publisher, opened, sent, kept, all: [...opened.values()] };
}

test.each(ANSWERS)(
  "each doc's news goes to the pages that have it as that who, and says nothing of whose it is, answered %s",
  async (answers) => {
    const { publisher, sent, all } = start(answers, (its) => its.map((o) => told(o.who as number, o.doc)));
    await publisher.deliver(all);
    const news = { doc: "list", kind: "a-thing", key: 1, fields: { n: 1 } };
    expect(sent).toEqual([
      ['["1","list"]', news],
      ['["2","list"]', news],
    ]);
    await publisher.deliver([]);
    expect(sent).toHaveLength(2);
  },
);

test.each(ANSWERS)(
  "pages that are shut out are closed once a doc is read, and before it is sent, answered %s",
  async (answers) => {
    const happened: string[] = [];
    const { publisher, sent, all } = start(
      answers,
      (its) => (happened.push("read"), its.map((o) => told(o.who as number, o.doc))),
      undefined,
      () => happened.push(`checked, ${sent.length} sent`),
    );
    expect(await publisher.deliver(all)).toHaveLength(2);
    expect([...happened, sent.length]).toEqual(["read", "checked, 0 sent", 2]);
  },
);

test("a doc closed as it was asked isn't told: opened again, it was sent whole", async () => {
  const start1 = start("at once", (its) => {
    start1.opened.set(docKey(1, "list"), doc(1, "list"));
    return its.map((o) => told(o.who as number, o.doc));
  });
  const { publisher, sent, all } = start1;
  await publisher.deliver(all);
  expect(sent.map(([topic]) => topic)).toEqual(['["2","list"]']);
});

test.each(ANSWERS)("where it fails, nothing is kept, so each doc is told again, answered %s", async (answers) => {
  const { publisher, sent, kept, all } = start(answers, () => {
    throw new Error("no answer");
  });
  expect(async () => publisher.deliver(all)).toThrow("no answer");
  await Bun.sleep(2);
  expect([sent, kept]).toEqual([[], []]);
});

test("a doc is kept as a relay has taken what is new in it, and isn't where that fails", async () => {
  let isDown = true;
  const relay = async () => {
    if (isDown) throw new Error("no relay");
  };
  const { publisher, kept, all } = start("later", (its) => its.map((o) => told(o.who as number, o.doc)), relay);
  expect(await publisher.deliver(all).catch((e: Error) => e.message)).toBe("no relay");
  expect(kept).toEqual([]);
  isDown = false;
  await publisher.deliver(all);
  expect(kept).toEqual(all);
});

test("a relay is given what is told in place of the pages", async () => {
  const relayed: Told[] = [];
  const { publisher, sent, all } = start(
    "at once",
    () => [told(1, "list")],
    (t) => void relayed.push(t),
  );
  await publisher.deliver(all);
  expect([relayed, sent]).toEqual([[told(1, "list")], []]);
});
