// The query and the delta, alone: a doc read whole, the parts of it a write may have changed asked again, and what is new
// in each open doc.
import { afterAll, expect, spyOn, test } from "bun:test";

import { createOpenDocs, type OpenDoc, openDoc, textsOf } from "../../../src/core/delta.ts";
import { createReader } from "../../../src/core/read.ts";
import { EVERYTHING, type Moment, NOTHING } from "../../../src/core/store.ts";
import { ANSWERS, fake } from "./fake.ts";

const error = spyOn(console, "error").mockImplementation(() => {});
afterAll(() => error.mockRestore());

type Rows = [kind: string, key: number, fields: object][];
/** What each part of each view says, whoever asks: a part is of one table, by its name. */
type Views = Record<string, Record<string, Rows | Error>>;

function start(answers: (typeof ANSWERS)[number], views: Views) {
  /** Each part asked for, by its table. */
  const asked: string[] = [];
  const on = fake(answers, {
    partsOf: async (view) =>
      Object.keys(views[view] ?? {}).map((table) => ({ reads: new Set([table]), clock: false, sort: false })),
    async ask(view, which, its) {
      const parts = Object.entries(views[view]!);
      asked.push(...which.map((i) => parts[i]![0]));
      const text = (i: number) => {
        const rows = parts[i]![1];
        if (rows instanceof Error) throw rows;
        return JSON.stringify(rows.map(([kind, key, fields]) => [kind, key, JSON.stringify(fields)]));
      };
      const texts = () => new Map(which.map((i) => [i, text(i)]));
      return new Map(its.map(({ who, doc }) => [JSON.stringify([String(who), doc]), texts()]));
    },
  });
  const query = createReader(on);
  const docs = createOpenDocs(on, query);
  const open = async (who: number, doc: string) => {
    const now = await query.readDoc(who, doc, docs.readings);
    const o = openDoc(who, doc, { said: textsOf(now), rev: now.rev });
    docs.byKey.set(JSON.stringify([String(who), doc]), o);
    asked.length = 0;
    return o;
  };
  /** What is new in some docs, which is then kept. */
  const ask = (its: OpenDoc[]) =>
    on.store.atOneMoment(
      (at) => docs.askAgain(at, its),
      (news) => news.flatMap(({ told, keep }) => (keep(), told)),
    );
  /** What is told once these tables are written to. */
  const written = async (...tables: string[]) => {
    await docs.markStale({ ...NOTHING, tables });
    return ask(docs.behind());
  };
  return { on, query, docs, asked, open, ask, written };
}

test.each(ANSWERS)(
  "a doc is read whole from each part of its view, and one with no view is empty, answered %s",
  async (answers) => {
    const { query } = start(answers, {
      doc_list: { list: [["a-list", 1, { name: "Shop" }]], item: [["an-item", 2, { text: "bread" }]] },
    });
    const { top, rev } = await query.readDoc(1, "list/1");
    expect(top).toEqual([
      { kind: "a-list", key: 1, fields: { name: "Shop" } },
      { kind: "an-item", key: 2, fields: { text: "bread" } },
    ]);
    expect(rev).toStartWith("~");
    expect((await query.readDoc(1, "nothing")).top).toEqual([]);
  },
);

test.each(ANSWERS)(
  "only the parts that read what was written are asked again, and only what changed is told, answered %s",
  async (answers) => {
    const views: Views = {
      doc_list: { list: [["a-list", 1, { name: "Shop" }]], item: [["an-item", 2, { text: "bread", done: 0 }]] },
    };
    const { docs, asked, open, written } = start(answers, views);
    await open(1, "list");
    expect(await written("somebody_else")).toEqual([]);
    expect(asked).toEqual([]);

    views.doc_list!.item = [
      ["an-item", 2, { text: "bread", done: 1 }],
      ["an-item", 3, { text: "milk", done: 0 }],
    ];
    const told = await written("item");
    expect(asked).toEqual(["item"]);
    expect(told.map(({ rev: _, ...t }) => t)).toEqual([
      { who: 1, doc: "list", kind: "an-item", key: 2, fields: { done: 1 }, some: 1 },
      { who: 1, doc: "list", kind: "an-item", key: 3, fields: { text: "milk", done: 0 } },
    ] as never);
    expect(docs.behind()).toEqual([]);

    views.doc_list!.item = [];
    expect((await written("item")).map((t) => [t.key, t.fields])).toEqual([
      [2, null],
      [3, null],
    ]);
  },
);

test.each(ANSWERS)("a doc told of agrees with one read afresh: its rev is the same, answered %s", async (answers) => {
  const views: Views = { doc_list: { item: [["an-item", 1, { text: "bread" }]] } };
  const { query, open, written } = start(answers, views);
  const o = await open(1, "list");
  for (const text of ["milk", "eggs", "bread"]) {
    views.doc_list!.item = [
      ["an-item", 1, { text }],
      ["an-item", 2, { text }],
    ];
    const told = await written("item");
    expect(told.at(-1)!.rev).toBe(o.rev);
    expect(o.rev).toBe((await query.readDoc(1, "list")).rev);
  }
});

test.each(ANSWERS)("a view that has another part now is read whole, answered %s", async (answers) => {
  const views: Views = { doc_list: { list: [["a-list", 1, {}]] } };
  const { query, docs, asked, open, ask } = start(answers, views);
  await open(1, "list");
  views.doc_list!.item = [["an-item", 2, {}]];
  await docs.markStale(NOTHING);
  expect(docs.behind()).toHaveLength(1); // though nothing written reached it
  const told = await ask(docs.behind());
  expect(asked).toEqual(["list", "item"]);
  expect(told.map((t) => t.kind)).toEqual(["an-item"]);
  expect(query.knownCount("doc_list")).toBe(2);
});

test.each(ANSWERS)(
  "a view that can't be asked leaves its docs as they were, behind, and the others are told, answered %s",
  async (answers) => {
    const views: Views = {
      doc_list: { item: [["an-item", 1, { n: 1 }]] },
      doc_note: { item: [["a-note", 1, { n: 1 }]] },
    };
    const { docs, open, ask, written } = start(answers, views);
    const [list] = [await open(1, "list"), await open(1, "note")];
    const { rev } = list;
    views.doc_list!.item = new Error("malformed JSON");
    views.doc_note!.item = [["a-note", 1, { n: 2 }]];
    expect((await written("item")).map((t) => t.doc)).toEqual(["note"]);
    expect(error.mock.lastCall).toEqual(["doc_list couldn't be asked:", "malformed JSON"]);
    expect([list.rev, docs.behind(), docs.askable()]).toEqual([rev, [list], []]);

    // the next write asks it again
    views.doc_list!.item = [["an-item", 1, { n: 2 }]];
    await docs.markStale(EVERYTHING);
    expect(docs.askable()).toHaveLength(2);
    expect((await ask(docs.behind())).map((t) => t.doc)).toEqual(["list"]);
  },
);

test("a doc is as it was until what is new in it is kept", async () => {
  const views: Views = { doc_list: { item: [["an-item", 1, { n: 1 }]] } };
  const { on, docs, open, ask } = start("at once", views);
  const o = await open(1, "list");
  const { rev } = o;
  views.doc_list!.item = [["an-item", 1, { n: 2 }]];
  await docs.markStale({ ...NOTHING, tables: ["item"] });
  const [news] = await on.store.atOneMoment(
    (at) => docs.askAgain(at, [o]),
    (news) => news,
  );
  expect([news!.told[0]!.fields, o.rev, docs.isBehind(o)]).toEqual([{ n: 2 }, rev, true]);
  expect(await ask([o])).toEqual(news!.told);
  expect([o.rev, docs.isBehind(o)]).toEqual([news!.told[0]!.rev!, false]);
});

test("a doc is known to say what it was told only where the parts that weren't asked say the same still", async () => {
  const { on, docs, asked, open } = start("at once", { doc_list: { list: [["a-list", 1, {}]], item: [] } });
  const o = await open(1, "list");
  const tellAt = async (at: string, isStill: Moment["isStill"]) => {
    await docs.markStale({ ...NOTHING, tables: ["list"] });
    await on.store.atOneMoment(
      (moment) => {
        const its: Moment = { ...moment, at, isStill, apart: (work) => moment.apart(() => work(its)) };
        return docs.askAgain(its, [o]);
      },
      (news) => news.forEach(({ keep }) => keep()),
    );
  };
  o.at = "first";
  await tellAt("second", (parts, at) => at === "first" && parts.every(({ reads }) => reads!.has("item")));
  expect([asked, o.at]).toEqual([["list"], "second"]);
  // `item` was written, and that is still to be told
  await tellAt("third", () => false);
  expect([asked, o.at]).toEqual([["list", "list"], undefined]);
  // what its writer's own write read isn't asked for
  const left = JSON.stringify([["a-list", 1, JSON.stringify({ name: "Shop" })]]);
  o.left = { said: [left, "[]"], at: "written" };
  await tellAt("fourth", (_parts, at) => at === "written");
  expect([asked.length, o.said[0], o.at]).toEqual([2, left, "written"]);
});
