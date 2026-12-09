// Files. A thing holds one by its name, `file:<sha256>.<ext>`, a field of its body like any other; and a file
// is let out through a document that holds it, to whoever that document is said to. So who reads a file is
// the view's to say, as who reads anything is. Where files are kept is a store: a folder (`folder(path)`), or
// S3 (`Bun.s3`, or an `S3Client` of your own).
import type { BunRequest } from "bun";

import { here, type Lightsail, type Who } from "./lightsail.ts";

/** A file as it is kept: what a store gives for a name, and what Bun's own files and S3's are. */
type Kept = {
  exists(): Promise<boolean>;
  write(data: Uint8Array, options?: object): Promise<number>;
  stream(): ReadableStream;
};

/** Where files are kept: anything that gives a file by its name, as `Bun.s3` does. */
export type Store = { file(name: string): Kept };

/** A folder to keep files in, made when the first is kept. */
export const folder = (path: string): Store => ({ file: (name) => Bun.file(`${path}/${name}`) });

/** A file's name is what's in it, and what kind of thing it says it is. */
const NAME = /^[0-9a-f]{64}\.[a-z0-9]{1,8}$/;
/** What a browser may show where it stands: anything else is taken down to be opened. */
const SHOWN = /^(image|audio|video)\//;

/** The passes given, for each app: who each is for, and when it ends. Kept here and nowhere else: a start
 * forgets them, and they are short. */
const given = new WeakMap<Lightsail, Map<string, { who: Who; until: number }>>();
const passes = (s: Lightsail) => given.get(s) ?? given.set(s, new Map()).get(s)!;

/** For the door (`door(s, words, paths(s))`): where an agent keeps a file and reads one. A path of its own,
 * good for a while (ten minutes), that says who asks without saying their link: a link is never put in
 * another address. In it `NAME` is the file's name and `DOC` the document that holds it. */
export const paths =
  (s: Lightsail, minutes = 10) =>
  (me: Who, at: string) => {
    const all = passes(s);
    for (const [pass, { until }] of all) if (until < Date.now()) all.delete(pass);
    const pass = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex");
    const until = Date.now() + minutes * 60_000;
    all.set(pass, { who: me, until });
    return {
      keep: `${at}/file/NAME?pass=${pass}`,
      read: `${at}/file/NAME?doc=DOC&pass=${pass}`,
      until: new Date(until).toISOString(),
    };
  };

/** The route to spread into `Bun.serve({ routes: { ...files(s, store) } })`. `max` is the most bytes one file
 * may be. `carried`: an app with a page whose link is in its address (`s.page(…, { carried: true })`) says
 * so, and only then is a link taken from this route's address too. */
export function files(s: Lightsail, store: Store, { max = 8 * 1024 * 1024, carried = false } = {}) {
  const no = (status: number, words: string) => new Response(words, { status });

  /** Keep what's sent, and answer its name: for the page to write into a thing. Its name is its content's, so
   * the same file sent twice is kept once. */
  async function keep(req: BunRequest<"/file/:name">) {
    if (!here(req)) return no(403, "not from here");
    if (Number(req.headers.get("content-length")) > max) return no(413, "that file is too big");
    // read as it comes, and no further than it may be: what it says of its own length may be nothing
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of req.body ?? []) {
      if ((size += part.length) > max) return no(413, "that file is too big");
      parts.push(part);
    }
    const bytes = Buffer.concat(parts);
    if (!bytes.length) return no(400, "there is nothing in that file");
    const ext = /\.([a-z0-9]{1,8})$/i.exec(req.params.name)?.[1]?.toLowerCase() ?? "bin";
    const name = `${new Bun.CryptoHasher("sha256").update(bytes).digest("hex")}.${ext}`;
    const kept = store.file(name);
    if (!(await kept.exists())) await kept.write(bytes, { type: Bun.file(name).type });
    return new Response(`file:${name}`, { status: 201 });
  }

  /** A file, through a document that holds it (`?doc=…`): not there, or not theirs, is the one answer. */
  async function give(req: BunRequest<"/file/:name">, me: string | number, doc: string) {
    const { name } = req.params;
    if (!NAME.test(name) || !s.holds(me, doc, `file:${name}`)) return no(404, "there is no such file");
    const kept = store.file(name);
    if (!(await kept.exists())) return no(404, "there is no such file");
    const type = Bun.file(name).type;
    return new Response(kept.stream(), {
      headers: {
        "content-type": type,
        // its name is its content: it never changes, so the browser that has it needn't ask again
        "cache-control": "private, max-age=31536000, immutable",
        // whatever it is, it is never this site's own page: it runs nothing, and is what its name says
        "content-security-policy": "sandbox; default-src 'none'",
        "x-content-type-options": "nosniff",
        // and where it was asked from is nobody else's to learn: its address may say a link, or a pass
        "referrer-policy": "no-referrer",
        "content-disposition": SHOWN.test(type) ? "inline" : "attachment",
      },
    });
  }

  return {
    /** `/file/:name`: PUT keeps a file and answers its name; GET, with `?doc=…`, gives one that document
     * holds. Who asks is the browser's link, the page's own carried one (`?link=…`), or a pass (`?pass=…`). */
    "/file/:name"(req: BunRequest<"/file/:name">) {
      const at = new URL(req.url).searchParams;
      // who asks: a pass the door gave (an agent's, for a while), or the browser's link, or the page's own
      const pass = at.get("pass");
      const held = pass == null ? undefined : passes(s).get(pass);
      const me =
        pass == null
          ? s.who((carried ? at.get("link") : null) ?? req.cookies.get("link"))
          : held && held.until > Date.now()
            ? held.who
            : null;
      if (me == null) return no(401, "That link opens nothing.");
      if (req.method === "PUT") return keep(req);
      if (req.method === "GET") return give(req, me, at.get("doc") ?? "");
      return new Response("a file is GET or PUT", { status: 405, headers: { allow: "GET, PUT" } });
    },
  };
}
