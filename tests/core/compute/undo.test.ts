// Undo beside compute: a member takes back what their agents did to their cells, and an agent its own alone.
import { expect, test } from "bun:test";

import { computing } from "./computing.ts";

/** A member's cells, two agents' links made by its owner, and what each says of a cell and of undo. */
async function withAgents() {
  const { s, db } = computing("", { trail: true, undo: true });
  const link = async (name: string) => {
    await s.write(1, { doc: "members", kind: "a-link", fields: { name } });
    return (await s.read(1, "members")).findLast((t) => t.kind === "a-link")!.key as number;
  };
  const [tide, wind] = [await link("Tide"), await link("Wind")];
  const put = async (who: number | string, name: string, value: unknown) =>
    s.write(who, {
      doc: "cells",
      kind: "a-cell",
      ...((await s.read(1, "cells")).some((c) => c.key === name)
        ? { key: name, fields: { json: JSON.stringify(value) } }
        : { fields: { name, json: JSON.stringify(value), shared: [] } }),
    });
  const rm = (who: number | string, name: string) =>
    s.write(who, { doc: "cells", kind: "a-cell", key: name, fields: null });
  const step = async (who: number | string, fields: object) => {
    try {
      await s.write(who, { doc: "undo", kind: "the-undo", fields: { ...fields } });
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  };
  return {
    s,
    db,
    link: { tide, wind },
    tide: `agent/${tide}`,
    wind: `agent/${wind}`,
    put,
    rm,
    // asked for as a page shows the step: by its id
    undo: (who: number | string, id?: number) => step(who, { step: "undo", id }),
    redo: (who: number | string, id?: number) => step(who, { step: "redo", id }),
    value: async (name: string) => (await s.read(1, "cells")).find((c) => c.key === name)?.fields?.json,
    history: async (who: number | string) => (await s.read(who, "undo"))[0]?.fields as Record<string, any> | undefined,
  };
}

test("a member takes back what their agents did, told whose it is; an agent steps through its own alone", async () => {
  const { tide, put, undo, redo, value, history } = await withAgents();
  await put(1, "guests", 4);
  await put(tide, "guests", 12);
  await put(1, "cost", 10);
  // the last is the member's own; the one before it Tide's, and said so
  expect(await history(1)).toMatchObject({ undo: 3, lastBy: null });
  expect(await history(tide)).toMatchObject({ undo: 1, lastBy: null });
  const mine = (await history(1))!.lastId;
  expect(await undo(1, mine)).toBe("");
  expect(await history(1)).toMatchObject({
    undo: 2,
    redo: 1,
    last: "cells",
    lastBy: "Tide",
    nextBy: null,
    nextId: mine,
  });
  // asked for as the step a page showed, one that has come first since isn't taken in its place
  expect(await undo(1, mine)).toBe("a change of Tide's comes first now: press Undo again if you mean it");
  const tides = (await history(1))!.lastId;
  expect([await value("guests"), await undo(1, tides), await value("guests")]).toEqual(["12", "", "4"]);
  expect(await redo(1, mine)).toBe("a change of Tide's comes first now: press Redo again if you mean it");
  expect([await redo(1, tides), await value("guests"), await undo(1, tides)]).toEqual(["", "12", ""]);
  // Tide sees that its change was taken back; and has nothing of the member's to undo
  expect(await history(tide)).toMatchObject({ undo: 0, redo: 1 });
  expect(await undo(tide)).toBe("nothing to undo");
  expect(await undo(1, tides)).toBe("a change of your own comes first now: press Undo again if you mean it");
  // the member writes: what they could redo, Tide's too, is over
  await put(1, "guests", 5);
  expect([(await history(1))?.redo, await history(tide)]).toEqual([0, undefined]);
  // an agent writes: what its member could redo is kept
  expect(await undo(1)).toBe("");
  await put(tide, "crew", 3);
  expect(await history(1)).toMatchObject({ redo: 1, lastBy: "Tide" });
  // one's own, written again in another tab, is no more the one this tab showed
  const shown = (await history(1))!.lastId;
  await put(1, "crew", 4);
  expect(await undo(1, shown)).toBe("a change of your own comes first now: press Undo again if you mean it");
});

test("a cell taken away by an agent, or changed by one and then taken away, comes back as it was, step by step", async () => {
  const { tide, wind, put, rm, undo, value, history } = await withAgents();
  await put(1, "guests", 4);
  await put(1, "guests", 5);
  await rm(tide, "guests");
  expect(await value("guests")).toBeUndefined();
  expect([await undo(1), await value("guests"), await undo(1), await value("guests")]).toEqual(["", "5", "", "4"]);
  // Wind changes it and the member takes it away: only the member can step back past that, so Wind's step is theirs
  await put(wind, "guests", 6);
  await rm(1, "guests");
  expect([await history(wind), (await history(1))?.undo, await undo(wind)]).toEqual([undefined, 3, "nothing to undo"]);
  expect([await undo(1), await value("guests"), await undo(1), await value("guests")]).toEqual(["", "6", "", "4"]);
  expect([await undo(1), await value("guests")]).toEqual(["", undefined]);
});

test("what an agent did can be taken back once its link is gone, by its name", async () => {
  const { s, link, tide, put, undo, value, history } = await withAgents();
  await put(1, "guests", 4);
  await put(tide, "guests", 12);
  await s.write(1, { doc: "members", kind: "a-link", key: link.tide, fields: null });
  expect(await history(1)).toMatchObject({ undo: 2, lastBy: "Tide" });
  expect([await undo(1), await value("guests")]).toEqual(["", "4"]);
  // a link that was never there takes nothing with it
  await expect(s.write(1, { doc: "members", kind: "a-link", key: 99, fields: null })).rejects.toThrow();
  expect(await history(1)).toMatchObject({ undo: 1, redo: 1 });
});

test("a link or a member taken away by SQL, not through members, gives or takes their steps as through it", async () => {
  const { db, link, tide, wind, put, history } = await withAgents();
  await put(tide, "guests", 12);
  await put(wind, "crew", 3);
  db.run(`delete from catboat_link where id = ?`, [link.tide]);
  expect(await history(1)).toMatchObject({ undo: 2, lastBy: "Wind" });
  db.run(`delete from catboat_link where id = ?`, [link.wind]);
  db.run(`insert into member (id, name, inviter) values (7, 'Cara', 1)`);
  db.run(`insert into catboat_undo (who, doc, kind, key, op) values ('7', 'cells', 'a-cell', 'x', 'add')`);
  db.run(`delete from member where id = 7`);
  expect(db.query(`select who, by from catboat_undo order by id`).all()).toEqual([
    { who: "1", by: "Tide" },
    { who: "1", by: "Wind" },
  ]);
});

test("a cell added is undone though it was changed and changed back since; one changed by another isn't", async () => {
  const { s, db, put, undo, value } = await withAgents();
  await put(1, "guests", 4);
  await Bun.sleep(5);
  await put(1, "guests", 12);
  await Bun.sleep(5);
  // the time it was set is another now, and is no reason to refuse
  expect([await undo(1), await value("guests"), await undo(1), await value("guests")]).toEqual([
    "",
    "4",
    "",
    undefined,
  ]);
  // a formula's answer changes with what it reads, and is no reason either
  await put(1, "guests", 4);
  await s.write(1, { doc: "cells", kind: "a-cell", fields: { name: "seats", formula: "{~/guests} * 2", shared: [] } });
  db.run(`update catboat_cell set value = '10' where path = 'seats'`);
  expect([await value("seats"), await undo(1), await value("seats")]).toEqual(["10", "", undefined]);
  // a value set by something undo keeps no step of, as a source does, isn't taken away
  db.run(`update catboat_cell set value = '9' where path = 'guests'`);
  expect([await undo(1), await value("guests")]).toEqual(["that can't be undone any more", "9"]);
});
