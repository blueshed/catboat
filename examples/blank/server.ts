import { Database } from "bun:sqlite";

import { lightsail } from "lightsail";
import { door } from "lightsail/door";
import { files, folder, paths, type Store } from "lightsail/files";
import { members } from "lightsail/members";
import { views } from "lightsail/views";

// what is kept, and its rules, are lists' own: only the page is another's
import lists from "../lists/lists.sql" with { type: "text" };
import { words } from "../lists/server.ts";
import page from "./index.html";

// lists' document, and one line more: it says the views too. And this app's rule for them
const sql =
  lists.replace("select * from members;", "select * from members union all select * from views;") +
  `drop trigger if exists first_member_approves;
   create trigger first_member_approves before update of approved on view_code when new.approver is not 1 begin
     select raise(abort, 'the first member approves what is everyone''s');
   end;`;

export const dev = process.env.NODE_ENV !== "production";
export const ROOT = process.env.ROOT_TOKEN ?? (dev ? "foo" : "");

/** The blank page: lists' store and rules, and a page with nothing on it. What the page is, is written. */
export function blank(
  file = process.env.BLANK ?? `${import.meta.dir}/blank.sqlite`,
  port = Number(process.env.PORT ?? 3433),
  root = ROOT,
  store: Store = folder(process.env.FILES ?? `${import.meta.dir}/files`),
  said = process.env.WRITER_TOKEN,
) {
  const db = new Database(file);
  db.run(`pragma foreign_keys = on; pragma journal_mode = wal; pragma busy_timeout = 5000`);
  members(db, views(sql), { root });
  const s = lightsail(db);
  // a page with nothing on it gives nobody a link for an agent: the first member has one from the start,
  // for whatever writes the page. It is said (WRITER_TOKEN), as the first member's own is; or, on your own
  // machine, made
  const link = () => s.open(1, "members").find((t) => t.kind === "a-link")?.body?.path as string | undefined;
  if (said && s.who(said, true) == null)
    db.run(`insert into member_link (token, who, label) values (seal(?), 1, 'Writer')`, [said]);
  if (!said && !link()) s.write(1, { doc: "members", kind: "a-link", body: { name: "Writer" } });
  const writer = said ? `/mcp/${said}` : link()!;
  s.close(1, ["members", "members", "members"]);

  const server = Bun.serve({
    port,
    routes: {
      ...s.page("/", page, { fresh: dev }),
      ...s.routes,
      ...files(s, store),
      "/mcp/:link": door(s, words + views.words, paths(s)),
    },
    websocket: s.websocket,
  });
  return { db, server, s, writer };
}
