// The publish, alone: what is new goes to the topic of each doc, and what fails leaves the docs to be told again.
import { expect, test } from "bun:test";

import type { Told } from "../../../../src/runtime/tell/compare.ts";
import type { openDocs } from "../../../../src/runtime/tell/delta.ts";
import { type OpenDoc } from "../../../../src/runtime/tell/open-doc.ts";
import { publishing } from "../../../../src/runtime/tell/publish.ts";
import { of } from "../../../../src/store/step.ts";
import { docKey } from "../../../../src/store/store.ts";
import { ANSWERS, fake } from "../fake.ts";

const doc = (who: number, name: string): OpenDoc => ({
  who,
  doc: name,
  view: `doc_${name}`,
  parts: [],
  rev: "~was",
  gen: 0,
  n: 1,
});
const told = (who: number, name: string): Told => ({ who, doc: name, kind: "a-thing", key: 1, fields: { n: 1 } });

function start(answers: (typeof ANSWERS)[number], ask: (docs: OpenDoc[]) => Told[], relay?: (t: Told) => void) {
  const on = fake(answers, {});
  const opened = new Map([doc(1, "list"), doc(2, "list")].map((o) => [docKey(o.who, o.doc), o]));
  const docs = {
    opened,
    *askAgain(its: OpenDoc[]) {
      return ask(yield* of(its));
    },
  } as unknown as ReturnType<typeof openDocs>;
  const publisher = publishing(on, docs, relay);
  const sent: [string, unknown][] = [];
  publisher.by({ publish: (topic: string, text: string) => sent.push([topic, JSON.parse(text)]) });
  return { on, publisher, opened, sent, all: [...opened.values()] };
}

test.each(ANSWERS)(
  "each doc's news goes to the pages that have it as that who, and says nothing of whose it is, answered %s",
  async (answers) => {
    const { on, publisher, sent, all } = start(answers, (its) => its.map((o) => told(o.who as number, o.doc)));
    expect(await on.run(publisher.deliver(all))).toHaveLength(2);
    const news = { doc: "list", kind: "a-thing", key: 1, fields: { n: 1 } };
    expect(sent).toEqual([
      ['["1","list"]', news],
      ['["2","list"]', news],
    ]);
    expect(await on.run(publisher.deliver([]))).toEqual([]);
  },
);

test("a doc closed as it was asked isn't told: opened again, it was sent whole", () => {
  const start1 = start("at once", (its) => {
    start1.opened.set(docKey(1, "list"), doc(1, "list"));
    return its.map((o) => told(o.who as number, o.doc));
  });
  const { on, publisher, sent, all } = start1;
  void on.run(publisher.deliver(all));
  expect(sent.map(([topic]) => topic)).toEqual(['["2","list"]']);
});

test.each(ANSWERS)("where it fails, each doc is as it was, to be told again, answered %s", async (answers) => {
  const { on, publisher, all } = start(answers, (its) => {
    for (const o of its) Object.assign(o, { rev: "~now", gen: 1 });
    throw new Error("no answer");
  });
  expect(async () => on.run(publisher.deliver(all))).toThrow("no answer");
  await Bun.sleep(0);
  expect(all.map((o) => [o.rev, o.gen])).toEqual([
    ["~was", 0],
    ["~was", 0],
  ]);
});

test("a relay is given what is told in place of the pages", () => {
  const relayed: Told[] = [];
  const { on, publisher, sent, all } = start(
    "at once",
    () => [told(1, "list")],
    (t) => relayed.push(t),
  );
  void on.run(publisher.deliver(all));
  expect([relayed, sent]).toEqual([[told(1, "list")], []]);
});
