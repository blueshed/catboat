// The publish, alone: what is new goes to the topic of each doc, and what fails leaves the docs to be told again.
import { expect, test } from "bun:test";

import type { Told } from "../../../../src/runtime/tell/compare.ts";
import type { createOpenDocs } from "../../../../src/runtime/tell/delta.ts";
import { type OpenDoc } from "../../../../src/runtime/tell/open-doc.ts";
import { createPublisher } from "../../../../src/runtime/tell/publish.ts";
import { docKey } from "../../../../src/store/store.ts";
import { ANSWERS } from "../fake.ts";

const doc = (who: number, name: string): OpenDoc => ({
  who,
  doc: name,
  view: `doc_${name}`,
  parts: [],
  rev: "~was",
  stale: new Set(),
  pages: 1,
});
const told = (who: number, name: string): Told => ({ who, doc: name, kind: "a-thing", key: 1, fields: { n: 1 } });

function start(answers: (typeof ANSWERS)[number], ask: (docs: OpenDoc[]) => Told[], relay?: (t: Told) => void) {
  const opened = new Map([doc(1, "list"), doc(2, "list")].map((o) => [docKey(o.who, o.doc), o]));
  const docs = {
    byKey: opened,
    async askAgain(its: OpenDoc[]) {
      if (answers === "later") await Bun.sleep(1);
      return ask(its);
    },
  } as unknown as ReturnType<typeof createOpenDocs>;
  const publisher = createPublisher(docs, relay);
  const sent: [string, unknown][] = [];
  publisher.setServer({ publish: (topic: string, text: string) => sent.push([topic, JSON.parse(text)]) });
  return { publisher, opened, sent, all: [...opened.values()] };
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
  "what is told once a write is kept is its answer, whichever telling told it, answered %s",
  async (answers) => {
    const { publisher, all } = start(answers, (its) => its.map((o) => told(o.who as number, o.doc)));
    const [one, two] = all as [OpenDoc, OpenDoc];
    await publisher.deliver([one]);
    expect(publisher.takeTold()).toEqual([]);
    publisher.kept();
    await publisher.deliver([two]);
    await publisher.deliver([one]);
    expect(publisher.takeTold().map(({ who }) => who)).toEqual([2, 1]);
    // it is answered, and what is told after is another's
    await publisher.deliver([one]);
    expect(publisher.takeTold()).toEqual([]);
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

test.each(ANSWERS)("where it fails, each doc is as it was, to be told again, answered %s", async (answers) => {
  const { publisher, all } = start(answers, (its) => {
    for (const o of its) Object.assign(o, { rev: "~now", stale: new Set([1]) });
    throw new Error("no answer");
  });
  expect(async () => publisher.deliver(all)).toThrow("no answer");
  await Bun.sleep(0);
  expect(all.map((o) => [o.rev, o.stale.size])).toEqual([
    ["~was", 0],
    ["~was", 0],
  ]);
});

test("a relay is given what is told in place of the pages", async () => {
  const relayed: Told[] = [];
  const { publisher, sent, all } = start(
    "at once",
    () => [told(1, "list")],
    (t) => relayed.push(t),
  );
  await publisher.deliver(all);
  expect([relayed, sent]).toEqual([[told(1, "list")], []]);
});
