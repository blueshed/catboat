import type { BunRequest, Server } from "bun";
import { app, database, dev } from "catboat/app";
import { assemblies } from "catboat/assemblies";
import { door } from "catboat/door";
import { files, fileTables, folder, paths, type Store } from "catboat/files";
import { forward } from "catboat/forward";
import type { SignIn } from "catboat/sign-in";
import { trail } from "catboat/trail";

import page from "./index.html";

// The blank page's own SQL: who's in, and the assemblies, and nothing more. What else is said, and what a write
// means, is written into it by them. And this app's rule for them: the first member approves.
const sql = `create view approvers (member) as select 1;`;

/** The blank page: a page with nothing on it, and a store with nothing but who's in. What the page is, what is
 * kept and what a write means, are written. `max` is the most bytes one file may be, as `files` has it unless said; a
 * `signIn` is how someone signs in with a browser in place of a link, as `catboat/app` has it unless said. */
export function blank(
  file = process.env.BLANK ?? `${import.meta.dir}/blank.sqlite`,
  port = Number(process.env.PORT ?? 3433),
  root?: string,
  store: Store = folder(process.env.FILES ?? `${import.meta.dir}/files`),
  said = process.env.WRITER_TOKEN,
  audited = process.env.TRAIL === "1",
  { max, signIn }: { max?: number; signIn?: SignIn } = {},
) {
  const db = database(file);
  fileTables(db);
  const a = assemblies(db, sql);
  const t = audited ? trail(db, a.sql, { keep: { rows: 1000, days: 90 } }) : null;
  // a store from before blank borrowed nothing had lists' SQL beneath it, and was brought forward with it as an
  // assembly of its own: run on every store there was, live's since 9 Dec, its code is gone, and its name kept so it
  // isn't run again
  forward(db)("lists' SQL is a change of its own", () => {});
  const { s, remake } = app(db, t ? t.sql : a.sql, { root, signIn });
  const tries = a.serve(s, remake);
  // a page with nothing on it gives nobody a link for an agent: the first member has one from the start, for
  // whatever writes the page. It is said (WRITER_TOKEN), as the first member's own is; or, on your own machine,
  // made
  const link = () => s.read(1, "members").find((t) => t.kind === "a-link")?.fields?.path as string | undefined;
  // Said, it is the writer's link as the first member's own is: one said before goes, and an end given it is
  // taken away, so it opens at every start (review 024)
  if (said) {
    db.run(`delete from catboat_link where member = 1 and label = 'Writer' and decrypt(token) is not ?`, [said]);
    if (!db.query(`select 1 from catboat_link where decrypt(token) = ?`).get(said))
      db.run(`insert into catboat_link (token, member, label) values (encrypt(?), 1, 'Writer')`, [said]);
    db.run(`update catboat_link set until = null where decrypt(token) = ?`, [said]);
  }
  if (!said && !link()) s.write(1, { doc: "members", kind: "a-link", fields: { name: "Writer" } });
  const writer = said ? `/mcp/${said}` : link()!;
  t?.serve(s);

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
      ...files(s, store, { carried: true, max }),
      ...tries,
      "/mcp/:link": door(s, a.words, paths(s)),
    },
    websocket: s.websocket,
  });
  return { db, server, s, writer };
}
