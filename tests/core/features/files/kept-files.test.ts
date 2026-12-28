// An app's files, asked with no server and no request (`kept-files.ts`): what is kept, whom it is given to, and why not. And
// what the route says where a store it asks doesn't answer.
import { expect, spyOn, test } from "bun:test";

import type { FilesOptions } from "catboat/files";

import { fileRoutes } from "../../../../src/features/files/files.ts";
import { keptFiles } from "../../../../src/features/files/kept-files.ts";
import { sqliteFileStore } from "../../../../src/features/files/sqlite/files.ts";
import type { Store } from "../../../../src/store/store.ts";
import { holding } from "./held.ts";

const sent = (words: string) => new Blob([words]).stream();

/** Files kept in memory, at a store that answers until it is `down`. */
function shelf() {
  const kept = new Map<string, Uint8Array>();
  const its = { down: false, kept };
  const up = <T>(answer: () => T) => {
    if (its.down) return Promise.reject(new Error("the bucket is away"));
    return Promise.resolve(answer());
  };
  const store: Store = {
    file: (name) => ({
      exists: () => up(() => kept.has(name)),
      write: (bytes) => up(() => (kept.set(name, bytes), bytes.length)),
      stream: () => new Blob([kept.get(name)! as Uint8Array<ArrayBuffer>]).stream(),
      delete: () => up(() => void kept.delete(name)),
    }),
  };
  return Object.assign(its, { store });
}

/** The first member's files, what they stand on, and a list to put one on. */
function filed(options: FilesOptions = {}) {
  const { db, s } = holding();
  const shelved = shelf();
  const on = sqliteFileStore(s);
  const put = (file: string) => db.run(`insert into item (list, text, file) values (1, 'bread', ?)`, [file]);
  return { s, on, put, shelved, files: keptFiles(s, shelved.store, on, options) };
}

test("a file is kept, and given through a doc that holds it to whoever has that doc", async () => {
  const { files, put } = filed();
  const kept = (await files.keep(1, "Bread.PNG", sent("a loaf"))) as { name: string };
  expect(kept.name).toMatch(/^file:[0-9a-f]{64}\.png$/);
  // no doc holds it yet, so it is nobody's to have, its keeper's either
  expect(await files.give(1, "list/1", kept.name)).toBeNull();
  put(kept.name);
  const given = await files.give(1, "list/1", kept.name);
  expect(given).toMatchObject({ type: "image/png", isPublic: false });
  expect(await new Response(given!.kept.stream()).text()).toBe("a loaf");
  // not through another doc, nor to someone nobody knows, nor by a name no file has
  expect(await files.give(1, "list/2", kept.name)).toBeNull();
  expect(await files.give(null, "list/1", kept.name)).toBeNull();
  expect(await files.give(1, "list/1", "../lists.sqlite")).toBeNull();
});

test("why a file isn't kept is said, and it leaves nothing", async () => {
  const { files, shelved } = filed({ max: 10, unheld: 12 });
  expect(await files.keep(1, "a.txt", sent("more than ten"))).toEqual({ refused: "tooBig" });
  expect(await files.keep(1, "a.txt", sent(""))).toEqual({ refused: "empty" });
  expect(shelved.kept.size).toBe(0);
  expect(await files.keep(1, "a.txt", sent("ten or so"))).toHaveProperty("name");
  expect(await files.keep(1, "b.txt", sent("and more"))).toEqual({ refused: "noRoom" });
  expect(shelved.kept.size).toBe(1);
});

test("where files are kept, or the database, can't be reached, the route says to ask again, and the log says why", async () => {
  const { s, on, put, shelved } = filed();
  const lost = Object.assign(new Error("connection closed"), { code: "ERR_POSTGRES_CONNECTION_CLOSED" });
  let bearer = async () => ({ who: 1 });
  const routes = fileRoutes(s, shelved.store, {}, { ...on, bearer: () => bearer() });
  using server = Bun.serve({ port: 0, routes });
  const at = `${server.url}file/`;
  const keep = (words: string) => fetch(`${at}a.txt?pass=p`, { method: "PUT", body: words });
  const name = await (await keep("a letter")).text();
  put(name);
  const read = () => fetch(`${at}${name}?doc=list/1&pass=p`);
  expect((await read()).status).toBe(200);

  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    shelved.down = true;
    for (const answer of [await keep("another"), await read()])
      expect([answer.status, answer.headers.get("retry-after")]).toEqual([503, "1"]);
    expect(log.mock.calls.map((said) => String(said[1]))).toEqual(
      Array(2).fill(expect.stringContaining("the bucket is away")),
    );
    shelved.down = false;
    expect((await keep("another")).status).toBe(201);
    bearer = () => Promise.reject(lost);
    expect((await read()).status).toBe(503);
  } finally {
    log.mockRestore();
  }
});
