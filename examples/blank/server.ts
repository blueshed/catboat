import { Database } from "bun:sqlite";

import type { BunRequest, Server } from "bun";
import { lightsail } from "lightsail";
import { assemblies } from "lightsail/assemblies";
import { door } from "lightsail/door";
import { files, folder, paths, type Store } from "lightsail/files";
import { forward } from "lightsail/forward";
import { members } from "lightsail/members";

import page from "./index.html";

// The blank page's own SQL: who's in, and the assemblies, and nothing more. What else is said, and what a write
// means, is written into it by them. And this app's rule for them: the first member approves.
const sql = `drop trigger if exists first_member_approves;
  create trigger first_member_approves before update of approved on assembly when new.approver is not 1 begin
    select raise(abort, 'the first member approves what is everyone''s');
  end;`;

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
  const a = assemblies(db, sql);
  // a store from before blank borrowed nothing had lists' SQL beneath it, and was brought forward with it as an
  // assembly of its own: run on every store there was, live's since 9 Dec, its code is gone, and its name kept so it
  // isn't run again
  forward(db)("lists' SQL is a change of its own", () => {});
  const remake = members(db, a.sql, { root });
  const s = lightsail(db);
  const tries = a.serve(s, remake);
  // a page with nothing on it gives nobody a link for an agent: the first member has one from the start, for
  // whatever writes the page. It is said (WRITER_TOKEN), as the first member's own is; or, on your own machine,
  // made
  const link = () => s.open(1, "members").find((t) => t.kind === "a-link")?.fields?.path as string | undefined;
  if (said && s.who(said, true) == null)
    db.run(`insert into member_link (token, who, label) values (seal(?), 1, 'Writer')`, [said]);
  if (!said && !link()) s.write(1, { doc: "members", kind: "a-link", fields: { name: "Writer" } });
  const writer = said ? `/mcp/${said}` : link()!;
  s.close(1, ["members", "members", "members"]);

  // a page of its own, by its path (`<customer-page>` at `/customer`): carried, its link in the address, or the
  // cookie with none. Its name is an element's: another (`/favicon.ico`) is no page (review 019)
  const pages = s.page("/:page", page, { fresh: dev, carried: true });
  type Serve = (req: BunRequest<"/:page">, at: Server<any>) => Response | Promise<Response>;
  const named = pages["/:page"] as Serve;
  const only: Serve = (req, at) =>
    /^[a-z][a-z0-9-]*$/.test(req.params.page)
      ? named(req, at)
      : new Response("There is no such page.", { status: 404 });
  const server = Bun.serve({
    port,
    routes: {
      ...s.page("/", page, { fresh: dev }),
      ...pages,
      "/:page": only,
      ...s.routes,
      ...files(s, store),
      ...tries,
      "/mcp/:link": door(s, a.words, paths(s)),
    },
    websocket: s.websocket,
  });
  return { db, server, s, writer };
}
