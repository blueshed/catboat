// An app's door, where the app keeps compute: what a tool may do beyond the store is said, and done.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { app } from "catboat/app";

import { until } from "../../until.ts";

test("MCP write tools advertise openWorldHint when compute can fetch, and edit_thing schema enforces fields xor patch", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  let fetches = 0;
  const fakeFetch = async () => {
    fetches++;
    return new Response(JSON.stringify({ temp: 18 }), { headers: { "content-type": "application/json" } });
  };
  const { s, door } = app(on, "", {
    root: "foo",
    assemblies: true,
    mcp: true,
    agent: { name: "bot", token: "bot-tok" },
    compute: { net: { fetch: fakeFetch, lookup: async () => [{ address: "93.184.216.34" }] } },
  });
  const srv = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  const rpc = async (method: string, params?: object): Promise<any> =>
    (
      await fetch(`http://127.0.0.1:${srv.port}${door}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      })
    ).json();
  try {
    const listed = (await rpc("tools/list")).result.tools as any[];
    const byName = Object.fromEntries(listed.map((t) => [t.name, t]));
    // Read tools remain closed-world; write tools advertise openWorldHint: true with compute on
    expect(byName.read_instructions.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
    expect(byName.list_docs.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
    expect(byName.read_doc.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
    expect(byName.add_thing.annotations).toEqual({ openWorldHint: true });
    expect(byName.edit_thing.annotations).toEqual({ openWorldHint: true });
    expect(byName.remove_thing.annotations).toEqual({ destructiveHint: true, openWorldHint: true });
    expect(byName.add_thing.description).toContain("outbound HTTP");
    expect(byName.edit_thing.description).toContain("exactly one of fields or patch");
    expect(byName.edit_thing.inputSchema.oneOf).toEqual([
      { required: ["fields"], not: { required: ["patch"] } },
      { required: ["patch"], not: { required: ["fields"] } },
    ]);

    // edit_thing refuses neither and both, and accepts either fields or patch
    const addCell = await rpc("tools/call", {
      name: "add_thing",
      arguments: { doc: "cells", kind: "a-cell", fields: { name: "note", json: '"a"' } },
    });
    expect(addCell.result.isError).toBeUndefined();
    const neither = await rpc("tools/call", {
      name: "edit_thing",
      arguments: { doc: "cells", kind: "a-cell", key: "note" },
    });
    expect(neither.result.isError).toBe(true);
    const both = await rpc("tools/call", {
      name: "edit_thing",
      arguments: {
        doc: "cells",
        kind: "a-cell",
        key: "note",
        fields: { json: '"b"' },
        patch: [{ op: "replace", path: "/json", value: '"c"' }],
      },
    });
    expect(both.result.isError).toBe(true);
    const byFields = await rpc("tools/call", {
      name: "edit_thing",
      arguments: { doc: "cells", kind: "a-cell", key: "note", fields: { json: '"b"' } },
    });
    expect(byFields.result.isError).toBeUndefined();
    const byPatch = await rpc("tools/call", {
      name: "edit_thing",
      arguments: {
        doc: "cells",
        kind: "a-cell",
        key: "note",
        patch: [{ op: "replace", path: "/json", value: '"c"' }],
      },
    });
    expect(byPatch.result.isError).toBeUndefined();

    // Adding and triggering a fetch source via MCP write tools makes outbound HTTP calls
    await rpc("tools/call", {
      name: "add_thing",
      arguments: {
        doc: "cells",
        kind: "a-cell",
        fields: {
          name: "sources/weather",
          json: JSON.stringify({ kind: "fetch", url: "https://example.com/w", every: 60000, into: "~/weather" }),
        },
      },
    });
    await until(() => fetches >= 1);
    const beforeRun = fetches;
    await rpc("tools/call", {
      name: "edit_thing",
      arguments: { doc: "cells", kind: "a-cell", key: "sources/weather", fields: { run: true } },
    });
    await until(() => fetches > beforeRun);
    expect(fetches).toBeGreaterThanOrEqual(2);
  } finally {
    await srv.stop(true);
    await s.drain();
    on.close();
  }
});
