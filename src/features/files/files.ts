// An app's files, over HTTP: the route `/file/:name`, and the addresses an agent is given for it.
//
// A thing refers to a file by its name, `file:<sha256>.<ext>`, in one of its fields. Whoever can read a doc can read the files
// its things refer to, so an app's views decide who sees a file, as they decide who sees anything else. A doc that a view
// shows to `anyone` lets its files be read with no link.
//
// The route works out who is asking, passes the question to the app's files (`kept-files.ts`), and turns the answer into a
// response. Who kept each file, and when, is in the database (`record.ts`). The bytes are in a `Store`: a folder
// (`folder(path)`), or S3 (`Bun.s3`, or an `S3Client`).
import type { BunRequest } from "bun";

import { type Catboat } from "../../runtime/loop.ts";
import { here, whileUp } from "../../runtime/routes.ts";
import { isLocalDocStore, type Store, type Who } from "../../store/store.ts";
import { pass } from "../people/links/pass.ts";
import { type FilesOptions, type FoundFile, keptFiles } from "./kept-files.ts";
import type { FileStore } from "./record.ts";
import { fileTables, sqliteFileStore } from "./sqlite/files.ts";

export { readBounded } from "../../runtime/bounded-body.ts";
export { openKept } from "../../store/kept-file.ts";
export { heldPass, pass, whosePass } from "../people/links/pass.ts";
export type { FilesOptions } from "./kept-files.ts";
export type { FileStore } from "./record.ts";
export { fileTables } from "./sqlite/files.ts";
export type { Store };

/** A folder to keep files in. It is made when the first file is kept. */
export const folder = (path: string): Store => ({ file: (name) => Bun.file(`${path}/${name}`) });

/** The files of an app on SQLite, as a route to spread into `Bun.serve({ routes: { ...files(s, store) } })`, or to pass to
 * `app(db, sql, { files })`. */
export function files(s: Catboat, store: Store, options: FilesOptions = {}) {
  if (isLocalDocStore(s.store)) fileTables(s.db);
  return fileRoutes(s, store, options, sqliteFileStore(s));
}

/** The route `/file/:name`, on either database. PUT keeps a file and answers its name. GET and HEAD, with `?doc=…`, answer a
 * file that doc refers to. The request says who is asking by the browser's sign-in link, by a guest page's own link
 * (`?link=…`), or by a pass (`?pass=…`). */
export function fileRoutes(s: Catboat, store: Store, options: FilesOptions, database: FileStore) {
  const files = keptFiles(s, store, database, options);

  /** Who is asking. A pass from a Preview also says which copy of the app to read. */
  async function whoAsks(req: BunRequest, pass: string | null): Promise<{ who: Who | null; copy?: Catboat }> {
    if (pass == null) return { who: await s.whoOf(req, options.guest ?? s.guest()) };
    return (await database.bearer(pass)) ?? { who: null };
  }

  return {
    "/file/:name": whileUp(s, async (req: BunRequest<"/file/:name">) => {
      const { name } = req.params;
      const query = new URL(req.url).searchParams;
      const { who, copy } = await whoAsks(req, query.get("pass"));

      if (req.method === "GET" || req.method === "HEAD") {
        try {
          const file = await files.give(who, query.get("doc") ?? "", name, copy);
          if (file) return sendFile(req, file);
        } catch (e) {
          if (copy && !(await whoAsks(req, query.get("pass"))).copy) return noLink(); // the Preview ended as its copy was read
          throw e;
        }
        // the same answer for a file that isn't there and one they may not read, so neither tells them which it is
        return who == null ? noLink() : refuse(404, "there is no such file");
      }

      if (who == null) return noLink();
      if (req.method !== "PUT")
        return new Response("a file is GET, HEAD or PUT", { status: 405, headers: { allow: "GET, HEAD, PUT" } });
      if (copy) return refuse(403, "a file isn't kept while an assembly is tried");
      if (!here(req)) return refuse(403, "not from here");
      const kept = await files.keep(who, name, req.body ?? new Blob().stream());
      if ("refused" in kept) return REFUSALS[kept.refused]();
      return new Response(kept.name, { status: 201, headers: { location: `/file/${kept.name}` } });
    }),
  };
}

const refuse = (status: number, words: string) => new Response(words, { status });
const noLink = () => refuse(401, "That link opens nothing.");
const REFUSALS = {
  tooBig: () => refuse(413, "that file is too big"),
  empty: () => refuse(400, "there is nothing in that file"),
  noRoom: () => refuse(413, "you have kept that much that nothing holds yet: put what you have kept in a thing first"),
};

/** The addresses at which a pass keeps a file and reads one, for whoever has it to fill in: `NAME` is the file's name, and
 * `DOC` the doc that refers to it. */
export const addresses = (origin: string, { pass, until }: { pass: string; until: number }) => ({
  keep: `${origin}/file/NAME?pass=${pass}`,
  read: `${origin}/file/NAME?doc=DOC&pass=${pass}`,
  until: new Date(until).toISOString(),
});

/** What an app gives its MCP endpoint (`mcp(s, words, paths(s))`) so that an agent can keep and read files. The pass lasts ten
 * minutes, and stops sooner if the agent's link does. */
export const paths =
  (s: Catboat, minutes = 10) =>
  (me: Who, at: string, link: string) =>
    addresses(
      at,
      pass(s, me, async () => (await s.whoHas(link, true)) === me, minutes),
    );

/** Send a file, so that nothing in it can run as part of the app's site. */
function sendFile(req: BunRequest, { kept, key, type, title, isPublic }: FoundFile) {
  const how = SHOWN_IN_PAGE.test(type) ? "inline" : "attachment";
  const disposition = contentDisposition(how, title, key);
  // a file's name is the hash of its content, so what a member's browser has kept is never out of date
  let caching: Record<string, string> = { "cache-control": "private, max-age=31536000, immutable" };
  if (isPublic) {
    // a public file is asked for every time, so that it stops being served as soon as its doc stops being public. The tag
    // covers its title too, so that a browser hears of a new one
    const etag = disposition === how ? `"${key}"` : `"${key}-${Bun.hash(disposition).toString(16)}"`;
    caching = { "cache-control": "no-cache", etag };
    if (hasTag(req.headers.get("if-none-match") ?? "", etag))
      return new Response(null, { status: 304, headers: { ...caching, "content-disposition": disposition } });
  }
  return new Response(req.method === "HEAD" ? null : kept.stream(), {
    headers: {
      ...caching,
      "content-disposition": disposition,
      "content-type": type,
      "content-security-policy": "sandbox; default-src 'none'",
      "x-content-type-options": "nosniff",
      // the address it was asked for from may have a link or a pass in it, which no other site should be told
      "referrer-policy": "no-referrer",
    },
  });
}

/** Whether an `If-None-Match` header (`*`, or a list of tags, weak or not) includes this tag. */
const hasTag = (header: string, etag: string) => header.trim() === "*" || !!header.match(/"[^"]*"/g)?.includes(etag);

/** The types a browser may show in a page. Any other is downloaded. */
const SHOWN_IN_PAGE = /^(image|audio|video)\//;
/** What can't be in a file's name: control characters, quotes, slashes, and the characters that reverse the direction of text,
 * which can disguise how a name ends. */
const UNSAFE = /[\p{Cc}\p{Bidi_Control}"/\\\s]+/gu;
const MAX_TITLE = 120;

/** The `Content-Disposition` header: whether to show the file or download it, and what to call it. The extension is always the
 * file's own, whatever its title says. The name is given twice (RFC 6266): in ASCII for old browsers, then in full. */
function contentDisposition(how: "inline" | "attachment", title: string | null, key: string) {
  const extension = key.slice(key.indexOf("."));
  let name = (title ?? "").replace(UNSAFE, " ").trim();
  if (name.toLowerCase().endsWith(extension)) name = name.slice(0, -extension.length).trim();
  if (!name) return how;
  name = [...name].slice(0, MAX_TITLE).join("") + extension;
  const ascii = name.replace(/[^ -~]|%/gu, "_");
  const full = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${how}; filename="${ascii}"; filename*=UTF-8''${full}`;
}
