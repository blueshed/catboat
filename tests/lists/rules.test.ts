// What a write to Lists means, and who hears it: its maker shares, names and deletes a list, and anyone it is shared with
// works it.
import { afterEach, expect, test } from "bun:test";

import { lists } from "../../examples/lists/server.ts";
import { pageBy } from "../core/runtime/heard.ts";

let stop: (() => unknown) | undefined;
afterEach(() => stop?.());

/** Peter (the first member) and Sam, whom he invited, each with their lists open; and Peter's list, open to him, with milk
 * on it. */
async function shopping() {
  const { db, server, s } = lists(":memory:", 0, "foo");
  stop = () => server.stop(true);
  const peter = await pageBy(server, "foo");
  await peter.say({ open: "members" });
  await peter.say({ doc: "members", kind: "a-member", key: 1, fields: { name: "Peter" } });
  const invited = await peter.say({ doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const sam = await pageBy(server, invited.fields!.path.slice(4));
  await peter.next(); // Sam is here
  peter.send({ open: "lists" });
  sam.send({ open: "lists" });
  const made = await peter.say({ doc: "lists", kind: "a-list", fields: { name: "Shopping" } });
  const doc = `list/${made.key}`;
  const list = { doc, kind: "the-list", key: made.key };
  const among = { doc: "lists", kind: "a-list", key: made.key };
  await peter.say({ open: doc });
  const milk = await peter.say({ doc, kind: "an-item", fields: { text: "milk" } });
  return { db, s, peter, sam, samId: invited.key!, made, doc, list, among, milk };
}
/** A list's body as its maker Peter sees it, and as Sam does, shared with her: it says whose it is. */
const his = (name: string) => ({ name, by: "Peter", mine: 1, colour: 1 });
const hers = (name: string) => ({ name, by: "Peter", mine: 0, colour: 1 });

test("it doesn't start without its first link", () => {
  expect(() => lists(":memory:", 0, "")).toThrow("ROOT_TOKEN isn't set");
});

test("a write goes through the document, and those who can read it hear it", async () => {
  const { db, s, peter, sam, samId, made, doc, list, among, milk } = await shopping();
  // adding has no id; a list says whose it is
  expect(made).toEqual({ doc: "lists", kind: "a-list", key: expect.any(Number), fields: his("Shopping") });
  expect(milk).toEqual({
    doc,
    kind: "an-item",
    key: expect.any(Number),
    fields: { text: "milk", done: 0, file: null },
  });
  await sam.quiet(); // it isn't Sam's to see

  // Sam can't read it, so can't write it or add to it
  sam.send({ open: doc });
  expect(await sam.say({ doc, kind: "an-item", fields: { text: "gin" } })).toEqual({ doc, no: "nothing changed" });
  expect(await sam.say({ ...list, fields: { name: "Sam's" } })).toEqual({ doc, no: "nothing changed" });

  // changing who can is heard like any other change: Sam hears the list, and all that's in it
  expect(await peter.say({ doc, kind: "a-share", fields: { name: "Sam" } })).toEqual({
    doc,
    kind: "a-share",
    key: samId,
    fields: { name: "Sam", mine: 1, colour: 2 },
    // who it's shared with stands before its items, as it is drawn
    after: ["the-list", 1],
  });
  // each new in the list says where it goes there: the list first, and each after the one before it, but the last
  expect(await sam.next(4)).toEqual(
    expect.arrayContaining([
      { ...among, fields: hers("Shopping") },
      { ...list, fields: hers("Shopping"), after: null },
      { doc, kind: "a-share", key: samId, fields: { name: "Sam", mine: 0, colour: 2 }, after: ["the-list", list.key] },
      milk,
    ]),
  );

  // a change says only what changed, and both hear that alone
  // (its id as a page sends it, from an attribute)
  const done = { ...milk, fields: { done: 1 }, some: 1 };
  expect(await sam.say({ doc, kind: "an-item", key: String(milk.key), fields: { done: 1 } })).toEqual(done);
  expect(await peter.next()).toEqual([done]);

  // may read but not write: refused in the app's own words, to the writer alone
  expect(await sam.say({ ...list, fields: { name: "Sam's" } })).toEqual({ doc, no: "only its maker names a list" });
  expect(await sam.say({ doc, kind: "a-share", key: samId, fields: null })).toEqual({
    doc,
    no: "only its maker stops sharing a list",
  });
  expect(await sam.say({ doc, kind: "a-share", fields: { name: "Peter" } })).toEqual({
    doc,
    no: "only its maker shares a list",
  });
  expect(await peter.say({ doc, kind: "a-share", fields: { name: " Sam " } })).toEqual({
    doc,
    no: "it is shared with them already",
  });
  for (const done of ["nope", null, 2])
    expect(await peter.say({ ...milk, fields: { done } })).toEqual({ doc, no: "an item is done or it isn't" });
  // written as it already is, a thing isn't changed: nobody is told, and the writer is told so
  expect(await peter.say({ ...milk, fields: { text: " milk ", done: 1 } })).toEqual({ doc, no: "nothing changed" });
  expect(await peter.say({ ...list, fields: { name: "Shopping" } })).toEqual({ doc, no: "nothing changed" });
  await sam.quiet();
  // a rule on a table refuses by its name
  expect(await peter.say({ ...list, fields: { name: " " } })).toEqual({ doc, no: "a list needs a name" });
  expect(await peter.say({ ...milk, fields: { text: "" } })).toEqual({ doc, no: "an item needs words" });
  expect(await peter.say({ doc, kind: "an-item", fields: {} })).toEqual({ doc, no: "an item needs words" });
  expect(await peter.say({ doc, kind: "a-share", fields: { name: "Nobody" } })).toEqual({
    doc,
    no: "nobody of that name",
  });

  // one row, two docs: its maker names it, and it's heard in both
  await peter.says({ ...list, fields: { name: "Food" } }, 2);
  expect(await sam.next(2)).toEqual(
    expect.arrayContaining([
      { ...among, fields: { name: "Food" }, some: 1 },
      { ...list, fields: { name: "Food" }, some: 1 },
    ]),
  );

  // a list reset is anyone's it's shared with, as a tick is, and both hear it; with nothing ticked, nothing changed;
  // and a reset doesn't carry a name past its maker
  const unticked = { ...milk, fields: { done: 0 }, some: 1 };
  expect(await sam.say({ ...list, fields: { reset: 1 } })).toEqual(unticked);
  expect(await peter.next()).toEqual([unticked]);
  expect(await sam.say({ ...list, fields: { reset: 1 } })).toEqual({ doc, no: "nothing changed" });
  expect(await sam.say({ ...list, fields: { name: "Sam's", reset: 1 } })).toEqual({
    doc,
    no: "only its maker names a list",
  });

  // a write with a mark of the page's own is answered with it, to the writer alone: done once what changed is
  // heard, or refused; a mark that isn't a number is no mark
  expect(await peter.says({ ...milk, fields: { done: 1 }, mark: 7 }, 2)).toEqual([
    { ...milk, fields: { done: 1 }, some: 1 },
    { doc, done: 7 },
  ]);
  expect(await sam.next()).toEqual([{ ...milk, fields: { done: 1 }, some: 1 }]);
  expect(await peter.say({ ...list, fields: { name: " " }, mark: 8 })).toEqual({
    doc,
    no: "a list needs a name",
    mark: 8,
  });
  expect(await peter.say({ ...list, fields: { name: " " }, mark: "8" })).toEqual({ doc, no: "a list needs a name" });
  await sam.quiet();

  // deleting: no body
  expect(await sam.say({ ...milk, fields: null })).toEqual({ ...milk, fields: null });
  expect(await peter.next()).toEqual([{ ...milk, fields: null }]);

  // unshared, Sam is told everything of it has gone
  peter.send({ doc, kind: "a-share", key: samId, fields: null });
  expect(await sam.next(3)).toEqual(
    expect.arrayContaining([
      { ...among, fields: null },
      { ...list, fields: null },
      { doc, kind: "a-share", key: samId, fields: null },
    ]),
  );

  // who can is data that can be asked
  expect(db.query(`select distinct who from docs where doc = ?`).all(doc)).toEqual([{ who: 1 }]);

  // closed, nothing is kept of what they had open
  peter.close();
  sam.close();
  while (s.heard().length) await Bun.sleep(5);
});

test("a list is deleted by its maker, with all that's on it", async () => {
  const { db, peter, sam, samId, doc, list, among, milk } = await shopping();
  await peter.say({ doc, kind: "a-share", fields: { name: "Sam" } });
  await sam.next();
  await sam.says({ open: doc }, 3);
  expect(await sam.say({ ...list, fields: null })).toEqual({ doc, no: "only its maker deletes a list" });

  const gone = [
    { ...among, fields: null },
    { ...list, fields: null },
    { ...milk, fields: null },
    { doc, kind: "a-share", key: samId, fields: null },
  ];
  expect(await peter.says({ ...list, fields: null }, 4)).toEqual(expect.arrayContaining(gone));
  expect(await sam.next(4)).toEqual(expect.arrayContaining(gone));
  expect(
    db.query(`select (select count(*) from list) + (select count(*) from item) + (select count(*) from share) n`).get(),
  ).toEqual({ n: 0 });
});
