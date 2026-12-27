// The runtime loop with nothing else on it, for the tests of what a page is told: a store on SQLite with people in it, an
// app's views, and pages that hear them.
import type { Database } from "bun:sqlite";

import { loop, type LoopOptions } from "../../../src/runtime/loop.ts";
import { type AuthOn, everyone } from "../../../src/runtime/who/auth.ts";
import { sqliteDocStore } from "../../../src/store/sqlite/sqlite.ts";
import { of } from "../../../src/store/step.ts";
import type { Who } from "../../../src/store/store.ts";

/** The loop on a store with this many people in `member`, numbered from 1, and with an app's `sql`. */
export function alone(db: Database, sql: string, { people = 1, ...options }: LoopOptions & { people?: number } = {}) {
  db.run(`create table if not exists member (id integer primary key, name text)`);
  for (let id = 1; id <= people; id++) db.run(`insert or ignore into member values (?, ?)`, [id, `p${id}`]);
  if (sql) db.run(sql);
  return loop(sqliteDocStore(db), options);
}

/** Auth where a page's link is the number of whoever has it, or whatever `who` says of it: null opens nothing. */
export const linked =
  (who: (link: string) => Who | null = (link) => Number(link) || null): AuthOn =>
  (on) => ({
    ...everyone()(on),
    visitor(req) {
      const token = req.cookies.get("link") ?? "";
      return of({ me: who(token), token, kept: token, isGuest: false });
    },
    current: (ws) => of(who(ws.data.link)),
    mayChange: () => true,
    shut: [4401, "That link opens nothing."],
    uninvited: "This page wants a link.",
  });

/** A page's socket, by its link: asked, it sends `message`, if one is said, and answers the next thing it hears, a close as
 * `closed`. `heard` is what it has heard and not been asked for. */
export async function pageOn(server: { port?: number }, link = "1") {
  const ws = new WebSocket(`ws://localhost:${server.port}/live`, {
    // @ts-expect-error Bun's WebSocket takes headers
    headers: { cookie: `link=${link}` },
  });
  const heard: Record<string, any>[] = [];
  let wake: (() => void) | undefined;
  const hear = (said: Record<string, any>) => {
    heard.push(said);
    wake?.();
  };
  ws.onmessage = (e) => hear(JSON.parse(e.data));
  ws.onclose = (e) => hear({ closed: e.code });
  await new Promise((resolve) => (ws.onopen = resolve));
  const next = async (message?: object) => {
    if (message) ws.send(JSON.stringify(message));
    if (!heard.length) await new Promise<void>((resolve) => (wake = resolve));
    return heard.shift()!;
  };
  return Object.assign(next, { heard });
}
