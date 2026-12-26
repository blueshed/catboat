// Blank's MCP door exposes the example assemblies as `example/<name>` references, with routes, tables, docs,
// components, sibling imports, and compute needs derived straight from their code.
import { expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { withExamples } from "../../examples/assemblies/catalog.ts";
import { callTool } from "../../examples/assemblies/door.ts";
import { started } from "./started.ts";

const { door } = started("catalog");

test("Blank's MCP door lists example assemblies and serves each worked out from its code", async () => {
  const opening = await callTool(door, "read_instructions", {});
  expect(opening).toContain("- `example/board`:");
  expect(opening).toContain("- `example/harbour`:");
  expect(opening).toContain("- `example/due`: Each job may have a day it is due. (alters job)");
  expect(opening).toContain("- `example/tasks`:");
  expect(opening).toContain("(extends ./home-page.js)");
  expect(opening).toContain("- `example/clock`: A Swiss railway clock at /clock, telling the time in Zurich. (no SQL)");

  // reading an example gives its derived metadata and every file, with shared CSS resolved
  const chat = await callTool(door, "read_instructions", { name: "example/chat" });
  expect(chat).toContain("- Route: `/chat`");
  expect(chat).toContain("- Tables: `room`, `joined`, `message`");
  expect(chat).toContain("- Docs: `rooms`, `room`");
  expect(chat).toContain("- Components: `a-message.js`, `a-room.js`, `chat-page.js`, `the-room.js`");
  expect(chat).toContain('- Places: `["columns.css","chat.css"]`');
  expect(chat).toContain("`columns.css`:\n\n```css\n");
  expect(chat).toContain("`chat.md`:\n\n```md\n");
  expect(chat).not.toContain('@import "../../columns.css"');

  // compute example derives cells and sources from its `.needs.json`
  const harbour = await callTool(door, "read_instructions", { name: "example/harbour" });
  expect(harbour).toContain("- Route: `/harbour`");
  expect(harbour).toContain("- Tables: `sailor`");
  expect(harbour).toContain("- Docs: `crew`");
  expect(harbour).toContain("- Needs: cells `harbour/max_wind`");
  expect(harbour).toContain("sources `harbour-weather`, `harbour-crew`, `harbour-winds`");
  expect(harbour).toContain("`harbour.needs.json`:\n\n```json\n");

  // desktop.md contains triple backticks, so it is fenced with four backticks
  const desktop = await callTool(door, "read_instructions", { name: "example/desktop" });
  expect(desktop).toContain("`desktop.md`:\n\n````md\n");
});

test("withExamples handles postgres overrides, compute-off filtering, missing roots, and edge cases", () => {
  // compute: false omits compute examples (`harbour`, `headcount`), keeps SQL/UI examples
  const noCompute = withExamples("Base", { compute: false, postgres: false }) as {
    instructions: string;
    named: Record<string, string>;
  };
  expect(noCompute.instructions).toBe("Base");
  expect(noCompute.named["example/board"]).toBeDefined();
  expect(noCompute.named["example/harbour"]).toBeUndefined();
  expect(noCompute.named["example/headcount"]).toBeUndefined();

  // postgres: true uses `postgres/` overrides where present and annotates SQLite-only examples
  const pg = withExamples({ instructions: "PG", named: {} }, { compute: true, postgres: true }) as {
    instructions: string;
    named: Record<string, string>;
  };
  expect(pg.named["example/harbour"]).toContain("(compute; PostgreSQL)");
  expect(pg.named["example/harbour"]).toContain("- SQL: PostgreSQL SQL included.");
  expect(pg.named["example/harbour"]).toContain("jsonb_build_object");
  expect(pg.named["example/board"]).toContain(
    "- SQL: SQLite SQL — translate views and triggers with the `postgres` reference.",
  );
  // search uses `create virtual table`, covering the virtual table branch
  expect(pg.named["example/search"]).toContain("- Tables: `note`, `note_words`, `asked`");

  // missing root directory returns base unchanged (e.g. compiled binary without folder)
  expect(withExamples("Alone", { compute: true, postgres: false }, "/no/such/dir/catboat-examples")).toEqual({
    instructions: "Alone",
    named: {},
  });

  // synthetic folder exercising empty dir, circular CSS imports, credentials in needs, fallback lead, and side-effect import
  const dir = join(tmpdir(), `catboat-catalog-${process.pid}-${Date.now()}`);
  try {
    mkdirSync(join(dir, "empty"), { recursive: true });
    mkdirSync(join(dir, "sample"), { recursive: true });
    writeFileSync(join(dir, "sample", "a.css"), `@import "./b.css";\nbody {}`);
    writeFileSync(join(dir, "sample", "b.css"), `@import "./a.css";\n@import "catboat/page.css";\np {}`);
    writeFileSync(join(dir, "sample", "sample.js"), `import "./other.js";\nexport const x = 1;`);
    writeFileSync(
      join(dir, "sample", "sample.needs.json"),
      JSON.stringify({ credentials: { api: { host: "api.example.com", header: "x-key" } } }),
    );
    writeFileSync(
      join(dir, "sample", "sample.sql"),
      `create or replace view if not exists doc_items as select 1;\ncreate view helper as select 1;`,
    );
    const out = withExamples("", { compute: true, postgres: false }, dir) as { named: Record<string, string> };
    expect(out.named["example/empty"]).toBeUndefined();
    expect(out.named["example/sample"]).toContain("# sample example assembly. (extends ./other.js; compute)");
    expect(out.named["example/sample"]).toContain("- Docs: `items`");
    expect(out.named["example/sample"]).toContain("- Needs: credentials `api`");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
