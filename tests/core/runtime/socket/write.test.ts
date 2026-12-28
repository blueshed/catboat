// The write, alone: refused in the app's words, answered with what was told, and only while the writer still may.
import { afterAll, expect, spyOn, test } from "bun:test";

import { createDocWriter } from "../../../../src/runtime/socket/write.ts";
import { runAsync } from "../../../../src/store/in-write.ts";
import { NOTHING } from "../../../../src/store/invalidation.ts";
import { FencedError, No, type Outcome, RevokedError, Unchanged, type Write } from "../../../../src/store/write.ts";
import { ANSWERS, auth, fake, page } from "../fake.ts";

const error = spyOn(console, "error").mockImplementation(() => {});
afterAll(() => error.mockRestore());

const add: Write = { doc: "list", kind: "an-item", fields: { text: "bread" } };
const WROTE = { ...NOTHING, tables: ["item"] };
const TOLD = [{ who: 1, doc: "list", kind: "an-item", key: 1, fields: { text: "bread" } }];

/** A store that answers a write as `answer` does, given whether its writer still may; and an auth of these `links`, which a
 * write may replace by `next`. */
function start(
  answers: (typeof ANSWERS)[number],
  answer: (may: () => unknown) => Outcome | Promise<Outcome>,
  next: string | null = null,
) {
  const links: Record<string, number> = { a: 1, agent: 1 };
  const on = fake(answers, {
    async write(me, _msg, _skip, writer) {
      if (writer?.renew) await runAsync(writer.renew());
      writer?.kept?.();
      return answer(() => writer?.who && writer.who() === me);
    },
  });
  const told: unknown[] = [];
  const used: unknown[] = [];
  const teller = {
    async tellWrite(make: (kept: () => void) => Promise<unknown>, writer: unknown) {
      let isKept = false;
      told.push([await make(() => (isKept = true)), writer]);
      return isKept ? TOLD : [];
    },
    watcher: () => {},
  };
  const asked = auth({
    current: (ws) => links[ws.data.link] ?? null,
    whoHas: (link) => links[link!] ?? null,
    renewed: () => next,
    wrote: (ws) => void used.push(ws),
  });
  return { links, told, used, write: createDocWriter(on, asked, teller).write };
}

test.each(ANSWERS)("a write kept is told, whose it is with it, and answers what was told, kept %s", async (answers) => {
  const { told, write } = start(answers, () => ({ wrote: WROTE }));
  expect(await write(1, add)).toEqual(TOLD);
  expect(told).toEqual([[WROTE, 1]]);
});

test("a write refused, or that changed nothing, tells nobody", async () => {
  const says = async (answer: () => Outcome, msg = add) => {
    const { told, write } = start("at once", answer);
    let said: unknown;
    try {
      await write(1, msg);
    } catch (e) {
      said = e;
    }
    expect(told).toEqual([]);
    return said as Error;
  };
  const throws = (e: Error) => () => {
    throw e;
  };
  expect((await says(() => ({ no: "only its maker names a list" }))).message).toBe("only its maker names a list");
  expect((await says(throws(new No("not now")))).message).toBe("not now");
  // the store's own words name its tables
  expect((await says(throws(new Error("no such table: item")))).message).toBe("that couldn't be written");
  expect(await says(() => ({ wrote: null }))).toBeInstanceOf(Unchanged);
  for (const e of [new FencedError(), new RevokedError()]) expect(await says(throws(e))).toBe(e);
  expect((await says(() => ({ wrote: WROTE }), { ...add, patch: [] })).message).toBe(
    "a write sends fields or patch, not both",
  );
});

test.each(ANSWERS)(
  "whether the writer still may is asked as the write is kept: of an agent by its link, answered %s",
  async (answers) => {
    const may: unknown[] = [];
    const { links, write } = start(answers, (its) => (may.push(its()), { wrote: WROTE }));
    await write(1, add);
    await write(1, add, undefined, "agent");
    delete links.agent;
    await write(1, add, undefined, "agent");
    expect(await Promise.all(may)).toEqual([undefined, true, false]);
  },
);

test("a page whose own write replaced what it came with is given what it goes on with, if there is any", async () => {
  const { ws } = page(1, { link: "gone" });
  const may: unknown[] = [];
  const by = (next?: string) => start("at once", (its) => (may.push(its()), { wrote: WROTE }), next);
  const linked = by("a new one");
  await linked.write(1, add, ws);
  expect(ws.data.next).toBe("a new one");
  ws.data.next = undefined;
  const signed = by();
  await signed.write(1, add, ws);
  expect(ws.data.next).toBeUndefined();
  ws.data.link = "a";
  await linked.write(1, add, ws);
  expect(ws.data.next).toBeUndefined();
  expect(may).toEqual([false, false, true]);
  expect(linked.used).toEqual([ws, ws]);
});
