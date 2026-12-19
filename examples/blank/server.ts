import type { BunRequest, Server } from "bun";
import { app, database, dev } from "catboat/app";
import { assemblies, preflightRetainedUpgrade } from "catboat/assemblies";
import { fileTables, folder, type Store } from "catboat/files";
import { forward } from "catboat/forward";
import type { SignIn } from "catboat/sign-in";

import page from "./index.html";

// The blank page's own SQL: who's in, and the assemblies, and nothing more. What else is said, and what a write
// means, is written into it by them. And this app's rule for them: the first member approves.
const sql = `create view approvers (member) as select 1;`;

export type BlankOptions = {
  port?: number;
  root?: string;
  store?: Store;
  writer?: string;
  trail?: boolean;
  undo?: boolean;
  max?: number;
  signIn?: SignIn;
};

/** Default data directory: beside this module from source, or `process.cwd()` inside a compiled binary (`/$bunfs`). */
export const defaultDir = (dir = import.meta.dir) => (dir.startsWith("/$bunfs") ? process.cwd() : dir);

/** The blank page: a page with nothing on it, and a store with nothing but who's in. What the page is, what is
 * kept and what a write means, are written. `max` is the most bytes one file may be, as `files` has it unless said; a
 * `signIn` is how someone signs in with a browser in place of a link, as `catboat/app` has it unless said. */
export function blank(file = process.env.BLANK ?? `${defaultDir()}/blank.sqlite`, options?: BlankOptions) {
  const {
    port = Number(process.env.PORT ?? 3433),
    root,
    store = folder(process.env.FILES ?? `${defaultDir()}/files`),
    writer: token = process.env.WRITER_TOKEN,
    trail = process.env.TRAIL === "1",
    undo = true,
    max,
    signIn,
  } = options ?? {};
  const db = database(file);
  preflightRetainedUpgrade(db);
  fileTables(db);
  const a = assemblies(db, sql);
  // a store from before blank borrowed nothing had lists' SQL beneath it, and was brought forward with it as an
  // assembly of its own: run on every store there was, live's since 9 Dec, its code is gone, and its name kept so it
  // isn't run again
  forward(db)("lists' SQL is a change of its own", () => {});
  const { s, remake } = app(db, a.sql, {
    root,
    signIn,
    trail: trail ? { keep: { rows: 1000, days: 90 } } : false,
    undo,
    files: { store, max },
    mcp: a.words,
    preview: a.preview,
  });
  const tries = a.serve(s, remake);
  // a page with nothing on it gives nobody a link for an agent: the first member has one from the start, for
  // whatever writes the page. It is said (WRITER_TOKEN), as the first member's own is; or, on your own machine,
  // made
  const link = () => s.read(1, "members").find((t) => t.kind === "a-link")?.fields?.path as string | undefined;
  // Said, it is the writer's link as the first member's own is: one said before goes, and an end given it is
  // taken away, so it opens at every start (review 024)
  if (token) {
    db.run(`delete from catboat_link where member = 1 and label = 'Writer' and decrypt(token) is not ?`, [token]);
    if (!db.query(`select 1 from catboat_link where decrypt(token) = ?`).get(token))
      db.run(`insert into catboat_link (token, member, label) values (encrypt(?), 1, 'Writer')`, [token]);
    db.run(`update catboat_link set until = null where decrypt(token) = ?`, [token]);
  }
  if (!token && !link())
    db.run(`insert into catboat_link (token, member, label) values (encrypt(lower(hex(randomblob(16)))), 1, 'Writer')`);
  const writer = token ? `/mcp/${token}` : link()!;

  // a page of its own, by its path (`<customer-page>` at `/customer`): guest, its link in the address, or the
  // cookie with none. Its name is an element's: another (`/favicon.ico`) is no page (review 019)
  const pages = s.page("/:page", page, { fresh: dev, guest: true });
  type Serve = (req: BunRequest<"/:page">, at: Server<unknown>) => Response | Promise<Response>;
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
      ...tries,
    },
    websocket: s.websocket,
  });
  return { db, server, s, writer };
}
