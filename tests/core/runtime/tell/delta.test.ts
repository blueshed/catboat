// The query and the delta, alone: a doc read whole, the parts of it a write may have changed asked again, and what is new
// in each open doc.
import { afterAll, expect, spyOn, test } from "bun:test";

import { queryOn } from "../../../../src/runtime/read/query.ts";
import { asTheyAre, openDocs } from "../../../../src/runtime/tell/delta.ts";
import { opening } from "../../../../src/runtime/tell/open-doc.ts";
import { EVERYTHING, NOTHING } from "../../../../src/store/sqlite/write/touched.ts";
import { ANSWERS, fake } from "../fake.ts";

const error = spyOn(console, "error").mockImplementation(() => {});
afterAll(() => error.mockRestore());

type Rows = [kind: string, key: number, fields: object][];
/** What each part of each view says, whoever asks: a part is of one table, by its name. */
type Views = Record<string, Record<string, Rows | Error>>;

function start(answers: (typeof ANSWERS)[number], views: Views) {
  /** Each part asked for, by its table. */
  const asked: string[] = [];
  const on = fake(answers, {
    partsOf: (view) =>
      Object.keys(views[view] ?? {}).map((table) => ({ reads: new Set([table]), clock: false, sort: false })),
    ask(view, which, its) {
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
    snapshot: (work) => work((ask) => ask(undefined)),
  });
  const query = queryOn(on);
  const docs = openDocs(on, query);
  const open = async (who: number, doc: string) => {
    const [o] = opening(who, doc, await on.run(query.whole(who, doc, docs.seen())), docs.gen());
    docs.opened.set(JSON.stringify([String(who), doc]), o);
    asked.length = 0;
    return o;
  };
  /** What is told once these tables are written to. */
  const written = async (...tables: string[]) => {
    await on.run(docs.mark({ ...NOTHING, tables }));
    return on.run(docs.askAgain(docs.behind()));
  };
  return { on, query, docs, asked, open, written };
}

test.each(ANSWERS)(
  "a doc is read whole from each part of its view, and one with no view is empty, answered %s",
  async (answers) => {
    const { on, query } = start(answers, {
      doc_list: { list: [["a-list", 1, { name: "Shop" }]], item: [["an-item", 2, { text: "bread" }]] },
    });
    const { top, rev } = await on.run(query.whole(1, "list/1"));
    expect(top).toEqual([
      { kind: "a-list", key: 1, fields: { name: "Shop" } },
      { kind: "an-item", key: 2, fields: { text: "bread" } },
    ]);
    expect(rev).toStartWith("~");
    expect((await on.run(query.whole(1, "nothing"))).top).toEqual([]);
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
  const { on, query, open, written } = start(answers, views);
  const o = await open(1, "list");
  for (const text of ["milk", "eggs", "bread"]) {
    views.doc_list!.item = [
      ["an-item", 1, { text }],
      ["an-item", 2, { text }],
    ];
    const told = await written("item");
    expect(told.at(-1)!.rev).toBe(o.rev);
    expect(o.rev).toBe((await on.run(query.whole(1, "list"))).rev);
  }
});

test.each(ANSWERS)("a view that has another part now is read whole, answered %s", async (answers) => {
  const views: Views = { doc_list: { list: [["a-list", 1, {}]] } };
  const { on, query, docs, asked, open } = start(answers, views);
  await open(1, "list");
  views.doc_list!.item = [["an-item", 2, {}]];
  await on.run(docs.mark(NOTHING));
  expect(docs.behind()).toHaveLength(1); // though nothing written reached it
  const told = await on.run(docs.askAgain(docs.behind()));
  expect(asked).toEqual(["list", "item"]);
  expect(told.map((t) => t.kind)).toEqual(["an-item"]);
  expect(query.countOf("doc_list")).toBe(2);
});

test.each(ANSWERS)(
  "a view that can't be asked leaves its docs as they were, behind, and the others are told, answered %s",
  async (answers) => {
    const views: Views = {
      doc_list: { item: [["an-item", 1, { n: 1 }]] },
      doc_note: { item: [["a-note", 1, { n: 1 }]] },
    };
    const { on, docs, open, written } = start(answers, views);
    const [list] = [await open(1, "list"), await open(1, "note")];
    const { rev } = list;
    views.doc_list!.item = new Error("malformed JSON");
    views.doc_note!.item = [["a-note", 1, { n: 2 }]];
    expect((await written("item")).map((t) => t.doc)).toEqual(["note"]);
    expect(error.mock.lastCall).toEqual(["doc_list couldn't be asked:", "malformed JSON"]);
    expect([list.rev, docs.behind(), docs.askable()]).toEqual([rev, [list], []]);

    // the next write asks it again
    views.doc_list!.item = [["an-item", 1, { n: 2 }]];
    await on.run(docs.mark(EVERYTHING));
    expect(docs.askable()).toHaveLength(2);
    expect((await on.run(docs.askAgain(docs.behind()))).map((t) => t.doc)).toEqual(["list"]);
  },
);

test("what is kept of a doc can be put back as it was", async () => {
  const views: Views = { doc_list: { item: [["an-item", 1, { n: 1 }]] } };
  const { docs, open, written } = start("at once", views);
  const o = await open(1, "list");
  const { rev } = o;
  const putBack = asTheyAre([o]);
  views.doc_list!.item = [["an-item", 1, { n: 2 }]];
  await written("item");
  expect(o.rev).not.toBe(rev);
  putBack();
  expect([o.rev, docs.isBehind(o)]).toEqual([rev, true]);
});
