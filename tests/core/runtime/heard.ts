// Someone at a page, for a test that says what they hear: each thing told them, one at a time and in turn.
import { expect } from "bun:test";

/** A thing as a page hears it, or what is said of a doc. */
export type Said = {
  doc?: string;
  kind?: string;
  key?: number;
  fields?: Record<string, any> | null;
  some?: number;
  no?: string;
  things?: Said[];
  after?: [string, number] | null;
  done?: number;
  mark?: number;
};

/** Someone at a page, by their link: what they've heard, and a way to wait for the next thing said. */
export async function pageBy(server: { port?: number }, link: string) {
  const heard: Said[] = [];
  let seen = 0;
  let waiting: (() => void) | undefined;
  const ws = new WebSocket(`ws://localhost:${server.port}/live`, {
    // @ts-expect-error Bun’s WebSocket takes headers; the page’s type doesn’t say so
    headers: { cookie: `link=${link}` },
  });
  // the rev a change ends with is kept by doc, apart from what was said: it is tested on its own
  const revs = new Map<string, string>();
  ws.onmessage = (e) => {
    const { rev, ...said } = JSON.parse(e.data);
    if (rev) revs.set(said.doc, rev);
    // a doc opened is told whole, in one: heard here a thing at a time, as a delta is
    if (said.things) for (const t of said.things) heard.push({ doc: said.doc, ...t });
    else heard.push(said);
    waiting?.();
  };
  /** The code its socket is closed with, when the server closes it; and the words it's closed with. */
  const ended = new Promise<CloseEvent>((done) => (ws.onclose = done));
  const closed = ended.then((e) => e.code);
  const why = ended.then((e) => e.reason);
  await new Promise((open) => (ws.onopen = open));
  const send = (m: object) => ws.send(JSON.stringify(m));
  /** The next n things said. A delta is told in no promised order, so they're found by kind. */
  async function next(n = 1) {
    seen += n;
    while (heard.length < seen) await new Promise<void>((r) => (waiting = r));
    return heard.slice(seen - n, seen);
  }
  return {
    heard,
    revs,
    why,
    send,
    /** A frame as it is, not made into JSON. */
    raw: (frame: string | ArrayBuffer) => ws.send(frame),
    closed,
    next,
    /** A write, and the n things it says to them. */
    async says(m: object, n = 1) {
      send(m);
      return next(n);
    },
    /** A write, and the one thing it says to them. */
    async say(m: object) {
      send(m);
      return (await next())[0]!;
    },
    /** Nothing more was said to them: a round trip of their own comes back first. */
    async quiet() {
      send({ doc: "lists", kind: "a-list", key: 0, fields: {} });
      expect(await next()).toEqual([{ doc: "lists", no: "nothing changed" }]);
      expect(heard.length).toBe(seen);
    },
    close: () => ws.close(),
  };
}
