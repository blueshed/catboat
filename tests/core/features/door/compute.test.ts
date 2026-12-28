// A member's cells by the door: an agent reads and writes them as any doc, and is given no credential to keep.
import { expect, test } from "bun:test";

import { mcp } from "catboat/mcp";

import { computing } from "../compute/computing.ts";
import { serve } from "../people/household.ts";

test("an agent at the door reads and writes its member's cells as docs, and gives no credential", async () => {
  const { db, s } = computing();
  db.run(`insert into catboat_link (token, member, label) values (encrypt('roots-agent'), 1, 'claude')`);
  const agent = serve(s, { "/mcp/:token": mcp(s) }).agent("/mcp/roots-agent");
  expect(
    await agent.call("add_thing", { doc: "cells", kind: "a-cell", fields: { name: "guests", json: "3", shared: [] } }),
  ).not.toHaveProperty("no");
  await agent.call("add_thing", {
    doc: "cells",
    kind: "a-cell",
    fields: { name: "total", formula: "{~/guests} * 2", shared: [] },
  });
  expect(JSON.stringify(await agent.call("read_doc", { doc: "cells" }))).toContain('"json":"6"');
  expect(
    await agent.call("add_thing", {
      doc: "credentials",
      kind: "a-credential",
      fields: { name: "k", host: "example.com", header: "X-Key", value: "test-not-a-real-key" },
    }),
  ).toEqual({ no: "a credential is given at your own page, never by an agent" });
  expect(await agent.call("list_docs")).toContain("cells");
  await s.drain();
});
