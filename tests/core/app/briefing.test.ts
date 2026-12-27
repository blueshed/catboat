// What an agent is told at blank's door: what comes first, what is asked for by name, and how much of it there is.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { catboat } from "catboat";
import { assemblies } from "catboat/assemblies";
import { briefing, type Instructions, mcp } from "catboat/mcp";
import { members } from "catboat/members";

import skill from "../../../src/features/door/door.md" with { type: "text" };

test("blank's door keeps assemblies.md inline, lists its references by name, and stays under budget", async () => {
  const { instructions: said, named } = briefing(assemblies.told, true) as Exclude<Instructions, string>;
  expect(Object.keys(named)).toEqual([
    "modelling",
    "query",
    "writes",
    "elements",
    "page",
    "patterns",
    "needs",
    "compute",
  ]);
  const all = [said, ...Object.values(named)].join("\n");
  expect(named.patterns).toStartWith("# Patterns: a game, a board, a log");
  expect(named.patterns).toContain('import { register } from "./home-page.js"');
  expect(named.modelling).toContain("Can this change be expressed as an addition");
  expect(all).not.toContain("## Contents");
  expect(all).not.toContain("](");
  // the repository's own paragraphs go, and only they: what follows a contents list is the reference's
  expect(all).not.toContain("In catboat's repository");
  expect(all).not.toContain("tests/<app>");
  // a skill's frontmatter is the repository's: what the door gives starts at its heading
  expect(named.modelling).toStartWith("# Modelling a CatBoat app\n");

  // measure what a client actually reads from the door, including an example app's skill doc (Northwind's is the
  // largest): the app's skill doc goes before blank's said in door.ts, and the whole answer must fit under ~45 KB
  const northwindSkill = await Bun.file(`${import.meta.dir}/../../../examples/northwind/northwind.md`).text();
  const fresh = new Database(":memory:");
  const w = assemblies(
    fresh,
    `create view doc_instructions (who, doc, kind, key, fields) as
      select a.who, 'instructions', 'a-word', 'northwind', json_object('text', '${northwindSkill.replaceAll("'", "''")}') from asks a;`,
  );
  const r = members(fresh, w.sql, { root: "foo" });
  const t = catboat(fresh);
  w.serve(t, r);
  await t.write(1, { doc: "members", kind: "a-link", fields: { name: "claude" } });
  const path = (await t.read(1, "members")).find((x) => x.kind === "a-link")!.fields!.path as string;
  const server = Bun.serve({ port: 0, routes: { "/mcp/:token": mcp(t, briefing(assemblies.told, true)) } });
  const told = async (args: object) => {
    const res = await fetch(`${server.url.origin}${path}`, {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "read_instructions", arguments: args },
      }),
    });
    return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  };
  try {
    const opening = await told({});
    expect(opening).toStartWith(skill);
    // the app's instructions doc comes before blank's assemblies.md, which stays in full in the first answer
    expect(opening.indexOf(northwindSkill)).toBeGreaterThan(0);
    expect(opening.indexOf("## Changing the app itself")).toBeGreaterThan(opening.indexOf(northwindSkill));
    for (const [name, text] of Object.entries(named)) {
      // listed by its heading, and not given until asked for
      expect(opening).toContain(`- \`${name}\`: ${text.match(/^# (.+)$/m)![1]}\n`);
      expect(opening).not.toContain(text);
      const body = await told({ name });
      expect(body).toBe(text);
      expect(Buffer.byteLength(body)).toBeLessThan(10_000);
    }
    // read by every agent before anything else: what is the door's and blank's own of it is kept short
    expect(Buffer.byteLength(opening) - Buffer.byteLength(northwindSkill)).toBeLessThan(13_000);
  } finally {
    await server.stop(true);
    fresh.close();
  }
});
