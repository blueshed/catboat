// The websocket, alone: who is let in, what each message does, and what it answers.
import { afterAll, expect, spyOn, test } from "bun:test";

import { createSockets, OPEN } from "../../../../src/runtime/socket/socket.ts";
import type { Socket } from "../../../../src/runtime/who/auth.ts";
import { FencedError, RevokedError } from "../../../../src/store/write.ts";
import { ANSWERS, auth, fake, page } from "../fake.ts";

const error = spyOn(console, "error").mockImplementation(() => {});
afterAll(() => error.mockRestore());

const SHUT = [4401, "That link opens nothing."] as const;

function start(answers: (typeof ANSWERS)[number]) {
  const says = {
    opens: undefined as Error | undefined,
    writes: undefined as Error | undefined,
    who: 1 as number | null,
    asks: undefined as Error | undefined,
    token: "a",
  };
  const did: unknown[][] = [];
  const on = fake(answers, { passing: (e) => (e as Error).message === "connection lost" });
  const sockets = createSockets(on, {
    auth: auth({
      async visitor() {
        const me = await Promise.resolve(says.who);
        return { me, token: says.token, kept: says.token, isGuest: false };
      },
      shut: SHUT,
      uninvited: "You need a link.",
    }),
    subscriber: {
      async open(me, doc, _ws, then) {
        await Promise.resolve();
        if (says.opens) throw says.opens;
        const now = { top: [{ kind: "an-item", key: 1, fields: {} }], rev: "~1" };
        did.push(["open", me, doc]);
        then?.(now);
        return now;
      },
      close: (me, docs) => void did.push(["close", me, ...docs]),
    },
    pages: {
      add: () => true,
      remove: () => true,
      whoIs: async () => {
        if (says.asks) throw says.asks;
        return says.who;
      },
      closeToRetry: (_ws, e) => void did.push(["lost", (e as Error).message]),
    },
    publisher: { setServer: () => {} },
    teller: { changed: async () => void did.push(["changed"]) },
    writer: {
      async writeFromPage(me, msg) {
        await Promise.resolve();
        if (says.writes) throw says.writes;
        did.push(["write", me, msg]);
      },
      takePlace: () => ({ before: Promise.resolve(), placed() {} }),
      whileHearing: (hear) => hear(),
    },
  });
  const one = page(1);
  /** What a page is sent for a message. */
  const say = async (m: unknown, p = one) => {
    p.sent.length = 0;
    await sockets.websocket.message(p.ws, typeof m === "string" ? m : JSON.stringify(m));
    await Bun.sleep(1);
    return [...p.sent];
  };
  return { on, sockets, says, did, one, say };
}

test.each(ANSWERS)(
  "a doc is opened whole, or not sent where the page has it, and closed, answered %s",
  async (answers) => {
    const { say, one, did } = start(answers);
    const things = [{ kind: "an-item", key: 1, fields: {} }];
    expect(await say({ open: "list" })).toEqual([{ doc: "list", rev: "~1", things }]);
    expect(await say({ open: "list", rev: "~1" })).toEqual([]);
    expect([...one.topics]).toEqual(['["1","list"]']);
    // it hears of the doc until it has closed it each time it opened it
    await say({ close: "list" });
    expect(one.topics.size).toBe(1);
    await say({ close: "list" });
    await say({ close: "list" });
    expect(one.topics.size).toBe(0);
    expect(did.filter(([what]) => what === "close")).toHaveLength(2);
    // a page from before a thing was told by some of its fields is told to load again
    await say({ open: "list", rev: "older" });
    expect(one.closed).toEqual([[4401, "This page is from before an update: load it again."]]);
  },
);

test.each(ANSWERS)(
  "a doc that can't be read, and one too many, are refused; what may pass closes the page, answered %s",
  async (answers) => {
    const { say, says, one, did } = start(answers);
    says.opens = new Error("malformed JSON");
    expect(await say({ open: "list" })).toEqual([{ doc: "list", no: "that couldn't be read" }]);
    says.opens = undefined;
    one.ws.data.docs.push(...Array<string>(OPEN).fill("list"));
    expect(await say({ open: "more" })).toEqual([{ doc: "more", no: "too many docs are open on this page" }]);
    if (answers === "at once") return;
    one.ws.data.docs.length = 0;
    says.opens = new Error("connection lost");
    expect(await say({ open: "list" })).toEqual([]);
    expect(did.at(-1)).toEqual(["lost", "connection lost"]);
  },
);

test.each(ANSWERS)("a write is answered by its mark, done or in the app's words, answered %s", async (answers) => {
  const { say, says, did, one } = start(answers);
  const write = { doc: "list", kind: "an-item", fields: { text: "bread" } };
  expect(await say({ ...write, mark: 7 })).toEqual([{ doc: "list", done: 7 }]);
  expect(did).toEqual([["write", 1, { ...write, mark: 7 }]]);
  expect(await say(write)).toEqual([]);
  const no = "a write names doc, kind and fields or patch (and key when editing or deleting)";
  for (const wrong of [
    { doc: "list", kind: "an-item" },
    { ...write, patch: [] },
    { ...write, Key: 1 },
  ])
    expect(await say({ ...wrong, mark: 8 })).toEqual([{ doc: "list", no, mark: 8 }]);
  says.writes = new Error("only its maker names a list");
  expect(await say({ ...write, mark: 9 })).toEqual([{ doc: "list", no: "only its maker names a list", mark: 9 }]);
  expect(await say("not JSON")).toEqual([{ no: "that isn't a message" }]);
  expect(await say([1])).toEqual([{ no: "that isn't a message" }]);
  says.writes = new RevokedError();
  await say(write);
  expect(one.closed).toEqual([[...SHUT]]);
  expect(await say(write)).toEqual([]); // it has gone
});

test.each(ANSWERS)(
  "a page that can't be asked after comes again, and nothing it wrote is made, answered %s",
  async (answers) => {
    const { say, says, did } = start(answers);
    says.asks = new Error("connection lost");
    expect(await say({ doc: "list", kind: "an-item", fields: { text: "bread" }, mark: 1 })).toEqual([]);
    expect(did).toEqual([["lost", "connection lost"]]);
  },
);

test.each(ANSWERS)(
  "a page whose link opens nothing is shut out, and one that goes as it is heard does nothing, answered %s",
  async (answers) => {
    const { say, says, sockets, did, one } = start(answers);
    const other = page(1);
    sockets.hear({ message: (ws, m) => (m.mine && ws.close(), !!m.heard), close: () => did.push(["heard it go"]) });
    await say({ heard: 1, open: "list" });
    await say({ mine: 1, open: "list" });
    expect(did).toEqual([]);
    says.who = null;
    await say({ open: "list" }, other);
    expect(other.closed).toEqual([[...SHUT]]);
    sockets.websocket.close(one.ws);
    expect(did).toEqual([["heard it go"], ["close", 1], ["changed"]]);
  },
);

test("a store another process has now throws, to be answered by whoever asked", async () => {
  const { say, says, did } = start("later");
  says.writes = new FencedError();
  await say({ doc: "list", kind: "an-item", fields: {} });
  expect(did).toEqual([["lost", "snapshot store is fenced"]]);
});

test("a socket is let in from this site alone, and one nobody's is told so", async () => {
  const { sockets, says, did } = start("at once");
  let data: Partial<Socket["data"]> = {};
  const server = { upgrade: (_: unknown, its: { data: Socket["data"] }) => ((data = its.data), its.data.who !== "") };
  const ask = (origin: string) =>
    sockets.live(false)(
      new Request("http://localhost/live", { headers: { origin, host: "localhost" } }) as never,
      server as never,
    );
  expect((await ask("http://elsewhere"))!.status).toBe(403);
  expect(await ask("http://localhost")).toBeUndefined();
  expect(data).toEqual({ link: "a", who: 1, docs: [], no: undefined });
  says.who = null;
  expect((await ask("http://localhost"))!.status).toBe(400); // the server couldn't take it
  expect(data.no).toBe(SHUT[1]);
  says.token = "";
  await ask("http://localhost");
  expect(data.no).toBe("You need a link.");

  const shut = page("", { no: "you need your link" });
  sockets.websocket.open(shut.ws);
  expect(shut.closed).toEqual([[4401, "you need your link"]]);
  sockets.websocket.open(page(1).ws);
  expect(did).toEqual([["changed"]]);
});

test.each(ANSWERS)(
  "what a page wrote before it went is made, and nothing else it asked, answered %s",
  async (answers) => {
    const { sockets, did, one } = start(answers);
    const write = { doc: "list", kind: "an-item", fields: { text: "bread" } };
    const heard = [write, { open: "list" }, write].map(async (m) =>
      sockets.websocket.message(one.ws, JSON.stringify(m)),
    );
    one.ws.close(1001, "");
    await Promise.all(heard);
    expect(did).toEqual([
      ["write", 1, write],
      ["write", 1, write],
    ]);
  },
);
