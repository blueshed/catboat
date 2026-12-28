// A sorted doc whose things come to hold others, and then hold none: each move is told, whichever it is.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { until } from "../../../../until.ts";
import { alone } from "../../alone.ts";

test("a sorted doc transitioning between nested and flat computes moved deltas and keeps flat state cleanly", async () => {
  const on = new Database(":memory:");
  on.run(`
    create table group_t (id integer primary key, name text, ord integer);
    create table child_t (id integer primary key, grp integer, name text);
    create view doc_board (who, doc, kind, key, fields, sort) as
      select 1, 'board', 'a-group', g.id,
        case when exists (select 1 from child_t c where c.grp = g.id)
          then json_object('name', g.name, 'items', json((
            select json_group_array(json_object('kind', 'a-child', 'key', c.id, 'fields', json_object('name', c.name)))
            from child_t c where c.grp = g.id
          )))
          else json_object('name', g.name)
        end,
        g.ord
      from group_t g
      union all
      select 1, 'board', 'a-child', c.id, json_object('name', c.name), c.id
      from child_t c;
    insert into group_t (id, name, ord) values (1, 'A', 1), (2, 'B', 2);
  `);
  const s = alone(on, "");
  const srv = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  try {
    const ws = new WebSocket(`ws://localhost:${srv.port}/live`);
    const inbox: Record<string, unknown>[] = [];
    ws.onmessage = (e) => inbox.push(JSON.parse(String(e.data)));
    await new Promise<void>((res, rej) => {
      ws.onopen = () => res();
      ws.onerror = () => rej(new Error("ws failed"));
    });
    // Open flat (no nested children yet -> o.kept is undefined)
    ws.send(JSON.stringify({ open: "board" }));
    await until(() => inbox.some((m) => Array.isArray(m.things)));
    inbox.length = 0;

    // Transition flat -> nested (exercises o.parts.flatMap in src/runtime/tell/open-doc.ts)
    on.run(`insert into child_t (id, grp, name) values (10, 1, 'one')`);
    await s.changed();
    await until(() => inbox.some((m) => m.kind === "a-group" && m.key === 1));
    inbox.length = 0;

    // Reorder while nested (exercises sort-order move check callback on nested delta)
    on.run(`update group_t set ord = 3 where id = 1`);
    await s.changed();
    await until(() => inbox.some((m) => m.kind === "a-group" && m.after !== undefined));
    inbox.length = 0;

    // Transition nested -> flat (exercises non-nested keep() in src/runtime/tell/compare.ts)
    on.run(`delete from child_t`);
    await s.changed();
    await until(() => inbox.some((m) => m.kind === "a-group" && m.key === 1));
    expect(inbox.find((m) => m.kind === "a-group" && m.key === 1)).toMatchObject({ some: 1, holds: 1 });
    ws.close();
  } finally {
    await srv.stop(true);
    on.close();
  }
});
