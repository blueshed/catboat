// The subscribe, alone: what a page was served with is what its socket opens, unless something was written meanwhile; and a
// doc that two pages have is told of together.
import { expect, test } from "bun:test";

import { queryOn } from "../../../../src/runtime/read/query.ts";
import { type Opened, subscribing } from "../../../../src/runtime/socket/subscribe.ts";
import { openDocs } from "../../../../src/runtime/tell/delta.ts";
import { docKey } from "../../../../src/runtime/tell/open-doc.ts";
import { publishing } from "../../../../src/runtime/tell/publish.ts";
import { telling } from "../../../../src/runtime/tell/tell.ts";
import { NOTHING } from "../../../../src/store/sqlite/write/touched.ts";
import { of } from "../../../../src/store/step.ts";
import { ANSWERS, fake, page } from "../fake.ts";

/** A list of one item, whose words are `says.text`; each time it is asked is counted. */
function start(answers: (typeof ANSWERS)[number]) {
  const says = { text: "bread", asked: 0, still: true, whileAsked: () => {} };
  const on = fake(
    answers,
    {
      partsOf: () => [{ reads: new Set(["item"]), clock: false, sort: false }],
      ask(_view, _which, its) {
        says.asked++;
        const text = JSON.stringify([["an-item", 1, JSON.stringify({ text: says.text })]]);
        says.whileAsked();
        return new Map(its.map(({ who, doc }) => [docKey(who, doc), new Map([[0, text]])]));
      },
      snapshot: (work) => work((ask) => ask(undefined)),
    },
    { touched: { take: () => NOTHING, still: () => says.still, others: () => false } } as never,
  );
  const query = queryOn(on);
  const docs = openDocs(on, query);
  const pages = {
    *check() {
      return yield* of(false);
    },
  };
  const publisher = publishing(on, docs);
  const sent: unknown[] = [];
  publisher.by({ publish: (_topic: string, text: string) => sent.push(JSON.parse(text)) });
  const teller = telling(on, docs, pages, publisher);
  const subscriber = subscribing(on, query, docs, pages, publisher, teller);
  const wrote = async (text: string) => {
    says.text = text;
    await on.run(docs.mark({ ...NOTHING, tables: ["item"] }));
  };
  return { on, docs, says, sent, subscriber, teller, wrote };
}
const textOf = (o: Opened | undefined) => o?.top.map((t) => t.fields!.text);

test.each(ANSWERS)(
  "a page's socket opens what it was served with, and nothing is asked twice, answered %s",
  async (answers) => {
    const { on, docs, says, subscriber } = start(answers);
    const { rev } = await on.run(subscriber.fill(1, "list"));
    const opened: Opened[] = [];
    const now = await on.run(subscriber.open(1, "list", page(1).ws, (o) => opened.push(o)));
    expect([now!.rev, textOf(now), says.asked]).toEqual([rev, ["bread"], 1]);
    expect(opened).toEqual([now!]);

    // the fill was for that page: another asks
    await on.run(subscriber.open(1, "list"));
    expect(says.asked).toBe(2);
    // it is open until the last of them closes it, and one it hasn't is nothing
    subscriber.close(1, ["list", "other"]);
    expect(docs.opened.size).toBe(1);
    subscriber.close(1, ["list"]);
    expect(docs.opened.size).toBe(0);
  },
);

test.each(ANSWERS)("what was written since a page was served is asked again, answered %s", async (answers) => {
  const { on, says, subscriber, wrote } = start(answers);
  await on.run(subscriber.fill(1, "list"));
  await wrote("milk");
  expect(textOf(await on.run(subscriber.open(1, "list")))).toEqual(["milk"]);
  expect(says.asked).toBe(2);
});

test.each(ANSWERS)(
  "the pages that have a doc already are told what the next to open it finds, answered %s",
  async (answers) => {
    const { on, sent, subscriber, wrote } = start(answers);
    await on.run(subscriber.open(1, "list"));
    await wrote("milk");
    const next = await on.run(subscriber.open(1, "list"));
    expect(sent).toEqual([{ doc: "list", kind: "an-item", key: 1, fields: { text: "milk" }, some: 1, rev: next!.rev }]);
  },
);

test.each(ANSWERS)("a page that has gone opens nothing, answered %s", async (answers) => {
  const { on, docs, subscriber } = start(answers);
  const { ws } = page(1);
  ws.close();
  expect(await on.run(subscriber.open(1, "list", ws))).toBeUndefined();
  expect(docs.opened.size).toBe(0);
});

test("where something is written as a doc is read, or the page goes, it is read again in turn", async () => {
  const { on, docs, says, subscriber, teller } = start("later");
  says.whileAsked = () => {
    says.whileAsked = () => {};
    says.text = "milk";
    void on.run(docs.mark(NOTHING));
  };
  expect(textOf(await on.run(subscriber.open(1, "list")))).toEqual(["milk"]);

  // it goes as it is read; as it waits its turn; and as it is read in turn
  for (const goesAt of [1, 2, 3]) {
    const { ws } = page(2);
    let n = 0;
    says.whileAsked = () => {
      if (++n === goesAt) ws.close();
      void on.run(docs.mark(NOTHING));
    };
    const busy = goesAt === 2 ? teller.inTurn(async () => (await Bun.sleep(5), ws.close())) : undefined;
    expect(await on.run(subscriber.open(2, "list", ws))).toEqual(
      goesAt === 3 ? (expect.anything() as never) : undefined,
    );
    await busy;
  }
});
