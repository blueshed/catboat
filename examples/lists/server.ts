import { Database } from "bun:sqlite";

import { lightsail } from "lightsail";
import { door } from "lightsail/door";
import { files, folder, paths, type Store } from "lightsail/files";
import { forward, has } from "lightsail/forward";
import { members } from "lightsail/members";

import page from "./index.html";
// as text, so a change to it restarts the server as any other file's does
import sql from "./lists.sql" with { type: "text" };

export const words = `Lists, shared by their maker.

- \`lists\`: the lists you see (a-list: name; by: whose it is; mine: 1 if yours; colour: the page's colour for its maker). Add one to make a list.
- \`list/<id>\`: one list: itself (the-list: name it there, or remove it to delete the list and all on it, if it is yours; write {"reset": 1} to untick everything on it), its items (an-item: text; done: 0 or 1; file: a file it holds, by its name, which a person gives it at their page and you may take off by writing null) and who it's shared with (a-share: add one by name, if the list is yours).
- \`members\`: who's in (a-member: name; by: who invited them; me: 1 on your own row; yours: 1 if you may remove them; path: their link, where it is yours to see) and, for a person, the links they made for agents (a-link: name, path; until: the moment it ends, if it does). An agent stands for the member who made its link: it is told no link, doesn't invite, names and removes no member, and doesn't make or change links.

- Add an item: \`add_thing {"doc": "list/1", "kind": "an-item", "fields": {"text": "bread"}}\`.
- Tick it: \`edit_thing {"doc": "list/1", "kind": "an-item", "key": 2, "fields": {"done": 1}}\`.

An item may hold a file (\`file\`: a picture, say). To give it one, ask \`file_path\`, PUT the file to \`keep\`, and write the name it answers into the item's \`file\`.`;

/** The first member's link is ROOT_TOKEN: `foo` on your own machine, and it must be said anywhere else.
 * LINK_KEY, if it is said, is what links are sealed with in the store: unsaid, they are kept as they are. */
export const dev = process.env.NODE_ENV !== "production";
export const ROOT = process.env.ROOT_TOKEN ?? (dev ? "foo" : "");
export const SECRET = process.env.LINK_KEY ?? "";
/** Where files are kept: a bucket, where S3_BUCKET names one (Bun reads its S3_* settings), else a folder. */
export const STORE: Store = process.env.S3_BUCKET ? Bun.s3 : folder(process.env.FILES ?? `${import.meta.dir}/files`);

export function lists(
  file = process.env.LISTS ?? `${import.meta.dir}/lists.sqlite`,
  port = Number(process.env.PORT ?? 3430),
  root = ROOT,
  secret = SECRET,
  store = STORE,
) {
  const db = new Database(file);
  // a row may not point at one that isn't there; and a file is written so that readers needn't wait
  db.run(`pragma foreign_keys = on; pragma journal_mode = wal; pragma busy_timeout = 5000`);
  forward(db)("an item may hold a file", () => {
    if (has(db, "item") && !has(db, "item", "file")) db.run(`alter table item add column file`);
  });
  members(db, sql, { secret, root });
  const s = lightsail(db, secret);

  const server = Bun.serve({
    port,
    routes: {
      ...s.page("/", page, { fresh: dev }),
      ...s.routes,
      ...files(s, store),
      "/mcp/:link": door(s, words, paths(s)),
    },
    websocket: s.websocket,
  });
  return { db, server };
}
