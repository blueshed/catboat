import { Database } from "bun:sqlite";

import { lightsail } from "lightsail";
import { door } from "lightsail/door";
import { files, folder, paths, type Store } from "lightsail/files";
import { forward, has } from "lightsail/forward";
import { members } from "lightsail/members";
import { views } from "lightsail/views";

// a store from before blank borrowed nothing had lists' SQL beneath it: brought forward, it is a change of its own
import lists from "../lists/lists.sql" with { type: "text" };
import page from "./index.html";

// The blank page's own SQL: who's in, and the views, and nothing more. What else is said, and what a write
// means, is written into it. And this app's rule for the views: the first member approves.
const sql = `drop view if exists document;
  create view document (who, doc, kind, id, body) as select * from members union all select * from views;
  drop trigger if exists first_member_approves;
  create trigger first_member_approves before update of approved on view_draft when new.approver is not 1 begin
    select raise(abort, 'the first member approves what is everyone''s');
  end;`;

/** Lists' SQL, as a change holds it: its document says the members, and the views. */
export const listed = (text: string) =>
  text.replace("select * from members;", "select * from members union all select * from views;");

export const dev = process.env.NODE_ENV !== "production";
export const ROOT = process.env.ROOT_TOKEN ?? (dev ? "foo" : "");

/** The blank page: a page with nothing on it, and a store with nothing but who's in. What the page is, what is
 * kept and what a write means, are written. */
export function blank(
  file = process.env.BLANK ?? `${import.meta.dir}/blank.sqlite`,
  port = Number(process.env.PORT ?? 3433),
  root = ROOT,
  store: Store = folder(process.env.FILES ?? `${import.meta.dir}/files`),
  said = process.env.WRITER_TOKEN,
) {
  const db = new Database(file);
  db.run(`pragma foreign_keys = on; pragma journal_mode = wal; pragma busy_timeout = 5000`);
  const v = views(db, sql);
  forward(db)("lists' SQL is a change of its own", () => {
    if (!has(db, "list") || !has(db, "view_draft")) return;
    db.run(`insert into view_draft (says, by, approved, approver, turn)
      values ('Lists: what is kept, what is said, and what a write means.', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), 1,
        (select coalesce(max(turn), 0) + 1 from view_draft))`);
    db.run(`insert into view_code (draft, name, code) values ((select max(id) from view_draft), 'lists.sql', ?)`, [
      listed(lists),
    ]);
    db.run(`insert or replace into view_live (name, draft) values ('lists.sql', (select max(id) from view_draft))`);
  });
  const remake = members(db, v.sql, { root });
  const s = lightsail(db);
  const tries = v.serve(s, remake);
  // a page with nothing on it gives nobody a link for an agent: the first member has one from the start, for
  // whatever writes the page. It is said (WRITER_TOKEN), as the first member's own is; or, on your own machine,
  // made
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
      // a page of its own, by its path (`customer.html` at `/customer`): carried, its link in the address
      ...s.page("/:page", page, { fresh: dev, carried: true }),
      ...s.routes,
      ...files(s, store),
      ...tries,
      "/mcp/:link": door(s, v.words, paths(s)),
    },
    websocket: s.websocket,
  });
  return { db, server, s, writer };
}
