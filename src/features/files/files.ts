// Files. A thing holds one by its name, `file:<sha256>.<ext>`, one of its fields like any other; and a file is let out
// through a doc that holds it, to whoever that doc is said to. So who reads a file is the view's to say, as who reads
// anything is: said to `anyone`, it is let out to whoever asks, with no link.
// Where files are kept is a store: a folder (`folder(path)`), or S3 (`Bun.s3`, or an `S3Client` of your own). There a file
// is `<sha256>.<ext>`; everywhere else it goes by its one name.
// Each file kept is recorded in `catboat_file`, by whom and when: one that no doc holds counts against its keeper,
// so far and no further. It is kept for good, unless SWEEP_FILES says how many days after it was last held (or kept)
// it is swept.
//
// This is the way in, for an app and for a request: `/file/:name` finds who asks, asks the files (`kept-files.ts`) for them, and
// says over HTTP what came of it. Which files are kept, by whom, is the record's (`record.ts`).
import type { BunRequest } from "bun";

import { type Catboat } from "../../runtime/loop.ts";
import { here, whileUp } from "../../runtime/routes.ts";
import { isLocalDocStore, type Store, type Who } from "../../store/store.ts";
import { pass } from "../people/links/pass.ts";
import { type FilesOptions, type Given, keptFiles } from "./kept-files.ts";
import type { FileStore } from "./record.ts";
import { fileTables, sqliteFileStore } from "./sqlite/files.ts";

export { readBounded } from "../../runtime/bounded-body.ts";
export { heldPass, pass, whosePass } from "../people/links/pass.ts";
export { type FilesOptions, openKept } from "./kept-files.ts";
export type { FileStore } from "./record.ts";
export { fileTables } from "./sqlite/files.ts";
export type { Store };

/** A folder to keep files in, made when the first is kept. */
export const folder = (path: string): Store => ({ file: (name) => Bun.file(`${path}/${name}`) });

/** `/file/:name`, over either database: PUT keeps a file and answers its name; GET (or HEAD), with `?doc=…`,
 * gives one that doc holds, to them or to anyone. Who asks is the browser's link, the page's own carried one
 * (`?link=…`), or a pass (`?pass=…`). */
export function fileRoutes(s: Catboat, store: Store, options: FilesOptions, its: FileStore) {
  const files = keptFiles(s, store, its, options);

  return {
    "/file/:name": whileUp(s, async (req: BunRequest<"/file/:name">) => {
      const { name } = req.params;
      const at = new URL(req.url).searchParams;
      const pass = at.get("pass");
      const by: { who: Who | null; copy?: Catboat } | undefined =
        pass == null ? { who: await s.whoOf(req, options.guest ?? s.guest()) } : await its.bearer(pass);
      const me = by?.who ?? null;
      if (req.method === "GET" || req.method === "HEAD") {
        const file = await files.give(me, at.get("doc") ?? "", name, by?.copy);
        // not there, or not theirs, is the one answer; and whoever has no link is told that alone
        return file ? sent(req, file) : me == null ? shut() : no(404, "there is no such file");
      }
      if (me == null) return shut();
      if (req.method !== "PUT")
        return new Response("a file is GET, HEAD or PUT", { status: 405, headers: { allow: "GET, HEAD, PUT" } });
      if (by?.copy) return no(403, "a file isn't kept while an assembly is tried");
      if (!here(req)) return no(403, "not from here");
      const kept = await files.keep(me, name, req.body ?? new Blob().stream());
      if ("no" in kept) return NOT_KEPT[kept.no]();
      return new Response(kept.name, { status: 201, headers: { location: `/file/${kept.name}` } });
    }),
  };
}

/** Where a pass keeps a file and reads one: `NAME` is the file's name, and `DOC` the doc that holds it. */
export const addresses = (at: string, { pass, until }: { pass: string; until: number }) => ({
  keep: `${at}/file/NAME?pass=${pass}`,
  read: `${at}/file/NAME?doc=DOC&pass=${pass}`,
  until: new Date(until).toISOString(),
});

/** For the door (`mcp(s, words, paths(s))`): where an agent keeps a file and reads one, by a pass good for a while
 * (ten minutes) while the agent's link opens the door. */
export const paths =
  (s: Catboat, minutes = 10) =>
  (me: Who, at: string, link: string) =>
    addresses(
      at,
      pass(s, me, async () => (await s.whoHas(link, true)) === me, minutes),
    );

/** The route to spread into `Bun.serve({ routes: { ...files(s, store) } })` (or pass via `app(db, sql, { files })`). */
export function files(s: Catboat, store: Store, options: FilesOptions = {}) {
  if (isLocalDocStore(s.store)) fileTables(s.db);
  return fileRoutes(s, store, options, sqliteFileStore(s));
}

const no = (status: number, words: string) => new Response(words, { status });
const shut = () => no(401, "That link opens nothing.");
/** What is said of a file that isn't kept. */
const NOT_KEPT = {
  big: () => no(413, "that file is too big"),
  empty: () => no(400, "there is nothing in that file"),
  full: () => no(413, "you have kept that much that nothing holds yet: put what you have kept in a thing first"),
};

/** A file given, over HTTP. */
function sent(req: BunRequest, { kept, key, type, called, theirs }: Given) {
  const how = SHOWN.test(type) ? "inline" : "attachment";
  const disp = disposition(how, called, key);
  const headers: Record<string, string> = { "content-disposition": disp };
  // its name is its content: it never changes, so the browser that has it needn't ask again
  if (theirs) headers["cache-control"] = "private, max-age=31536000, immutable";
  else {
    // one said to anyone is asked for each time, so it is given no more once it isn't said; its tag is of what it is
    // called too, so a new name is heard
    const etag = disp === how ? `"${key}"` : `"${key}-${Bun.hash(disp).toString(16)}"`;
    Object.assign(headers, { "cache-control": "no-cache", etag });
    if (ifNoneMatch(req.headers.get("if-none-match") ?? "", etag)) return new Response(null, { status: 304, headers });
  }
  return new Response(req.method === "HEAD" ? null : kept.stream(), {
    headers: {
      ...headers,
      "content-type": type,
      // whatever it is, it is never this site's own page: it runs nothing, and is what its name says
      "content-security-policy": "sandbox; default-src 'none'",
      "x-content-type-options": "nosniff",
      // and where it was asked from is nobody else's to learn: its address may say a link, or a pass
      "referrer-policy": "no-referrer",
    },
  });
}

/** Whether what a browser has (`If-None-Match`: `*`, or a list of tags, weak ones too) is this. */
const ifNoneMatch = (header: string, etag: string) =>
  header.trim() === "*" || !!header.match(/"[^"]*"/g)?.includes(etag);

/** What a browser may show where it stands: anything else is taken down to be opened. */
const SHOWN = /^(image|audio|video)\//;
/** What a name may not have in it, where it is a header's and then a file's: a control character, one that turns the
 * words round (a name could be made to look as if it ended otherwise), a quote or a slash: each, with the spaces by
 * it, is one space. */
const UNSAFE = /[\p{Cc}\p{Bidi_Control}"/\\\s]+/gu;
/** The most characters of a name that are sent. */
const LONG = 120;
/** How a file is let out: shown or taken down, and by what name, where its doc says one (`called`). It ends as the
 * file does, whatever the name says. Sent twice (RFC 6266): in ASCII, and whole, which a browser takes first. */
function disposition(how: "inline" | "attachment", called: string | null, key: string) {
  const ext = key.slice(key.indexOf("."));
  let name = (called ?? "").replace(UNSAFE, " ").trim();
  if (name.toLowerCase().endsWith(ext)) name = name.slice(0, -ext.length).trim();
  if (!name) return how;
  name = [...name].slice(0, LONG).join("") + ext;
  const whole = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${how}; filename="${name.replace(/[^ -~]|%/gu, "_")}"; filename*=UTF-8''${whole}`;
}
