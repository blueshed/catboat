// An agent's files: the door says where one is kept and read, by a pass, for a while.
import { afterEach, expect, test } from "bun:test";
import { tmpdir } from "node:os";

import { files, folder, paths } from "catboat/files";
import { mcp } from "catboat/mcp";

import { holding } from "../files/held.ts";

const dir = `${tmpdir()}/kept`;
const { db, s } = holding({ secret: "a key" });
const server = Bun.serve({
  port: 0,
  routes: { ...files(s, folder(dir)), "/mcp/:token": mcp(s, "", paths(s), folder(dir)) },
});
const at = server.url.origin;
db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1)`);
db.run(`insert into share (list, member) values (1, 2)`);
const stops: (() => unknown)[] = [() => server.stop(true)];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

const picture = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const sha = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

test("an agent keeps a file and reads one by a path the door gives: for a while, and without its link", async () => {
  db.run(`insert into catboat_link (token, member, label) values (encrypt('sams-agent'), 2, 'claude')`);
  const ask = async (name: string, args = {}) => {
    const res = await fetch(`${at}/mcp/sams-agent`, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const { result } = await res.json();
    return result.isError ? { no: result.content[0].text } : JSON.parse(result.content[0].text);
  };
  // its link keeps no file: a link isn't put in another address
  expect((await fetch(`${at}/file/a.png?link=sams-agent`, { method: "PUT", body: picture })).status).toBe(401);
  // the door's tool description advertises passing the kept file name unchanged
  const listed = await (
    await fetch(`${at}/mcp/sams-agent`, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    })
  ).json();
  const fileTool = listed.result.tools.find((t: any) => t.name === "file_path");
  expect(fileTool.description).not.toContain("without `file:`");
  expect(fileTool.description).toContain("NAME as returned by `keep`");
  // the door says where, for ten minutes: a path that says who asks, and not their link
  const path = await ask("file_path");
  expect(path).toEqual({
    keep: expect.stringMatching(new RegExp(`^${at}/file/NAME\\?pass=[0-9a-f]{32}$`)),
    read: expect.stringMatching(new RegExp(`^${at}/file/NAME\\?doc=DOC&pass=[0-9a-f]{32}$`)),
    until: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
  });
  expect(JSON.stringify(path)).not.toContain("sams-agent");
  expect(new Date(path.until).getTime() - Date.now()).toBeGreaterThan(9 * 60_000);
  // kept by it: the answer is the file's name, for a thing to hold
  const label = new Uint8Array([137, 80, 78, 71, 9, 9, 9]);
  const kept = await fetch(path.keep.replace("NAME", "label.png"), { method: "PUT", body: label });
  const name = `file:${sha(label)}.png`;
  expect([kept.status, await kept.text()]).toEqual([201, name]);
  // held by a thing, through the door as any field is; then read by the same path, through that doc
  const [item] = await ask("add_thing", { doc: "list/1", kind: "an-item", fields: { text: "bread", file: name } });
  expect(item.fields.file).toBe(name);
  const read = (doc: string) => fetch(path.read.replace("NAME", name).replace("DOC", doc));
  expect([(await read("list/1")).status, await (await read("list/1")).bytes()]).toEqual([200, label]);
  // it is the agent's member's reach, no more: not through a doc they don't have
  expect((await read("list/99")).status).toBe(404);
  // a pass is its agent's link's: ended, the pass opens nothing either, to read or to keep; again, it does
  db.run(`update catboat_link set until = '2000-01-01T00:00:00Z' where label = 'claude'`);
  expect((await read("list/1")).status).toBe(401);
  expect((await fetch(path.keep.replace("NAME", "label.png"), { method: "PUT", body: label })).status).toBe(401);
  db.run(`update catboat_link set until = null where label = 'claude'`);
  expect((await read("list/1")).status).toBe(200);
  // a pass nobody was given, or one past its time, opens nothing
  expect(
    (await fetch(path.keep.replace(/pass=.*/, "pass=" + "0".repeat(32)), { method: "PUT", body: label })).status,
  ).toBe(401);
  const late = Bun.serve({
    port: 0,
    routes: { ...files(s, folder(dir)), "/mcp/:token": mcp(s, "", paths(s, -1)) },
  });
  stops.push(() => late.stop(true));
  const old = await (
    await fetch(`${late.url.origin}/mcp/sams-agent`, {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "file_path", arguments: {} },
      }),
    })
  ).json();
  const gone = JSON.parse(old.result.content[0].text);
  expect((await fetch(gone.keep, { method: "PUT", body: label })).status).toBe(401);
  // a door told of no files offers no such tool
  const bare = Bun.serve({ port: 0, routes: { "/mcp/:token": mcp(s) } });
  stops.push(() => bare.stop(true));
  const none = await (
    await fetch(`${bare.url.origin}/mcp/sams-agent`, {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "file_path", arguments: {} },
      }),
    })
  ).json();
  expect(none.result.content[0].text).toBe("no tool called file_path");
});
