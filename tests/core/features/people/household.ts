// People in a store, each with a link of their own, for the tests of every layer from this one up: the server they come in
// to, a page of theirs, and an agent at the door.
import { Database } from "bun:sqlite";
import { afterEach } from "bun:test";

import { type Catboat, catboat, type CatboatOptions } from "../../../../src/features/people/catboat.ts";
import { members, type Options } from "../../../../src/features/people/members/members.ts";
import type { Migrations, SQL } from "../../../../src/store/store.ts";
import { pageBy } from "../../runtime/heard.ts";
import { LISTED } from "../../store/lists.ts";

/** The lists where people come and go: what becomes of a removed member's is the app's to say. */
export const LISTS = {
  lists: LISTED,
  "what a member leaves": `create trigger member_leaves before delete on member begin
    delete from share where member = old.id;
    update list set maker = old.inviter where maker = old.id;
  end`,
};

/** What `household` is given besides an app's SQL: a store to use, and what `members` and `catboat` take. */
export type HouseholdOptions = Partial<Options> & CatboatOptions & { db?: Database };

/** A store as `app` opens one, in memory or in a file. */
export function storeAt(file = ":memory:") {
  const db = new Database(file);
  db.run(`pragma foreign_keys = on; pragma legacy_alter_table = off; pragma journal_mode = wal`);
  return db;
}

/** An app of people and their lists, or of an app's own SQL or migrations, where the first member's link is `foo`. */
export function household(
  sql: SQL | Migrations = LISTS,
  { db = storeAt(), root = "foo", ...options }: HouseholdOptions = {},
) {
  const [every, migrations] = typeof sql === "object" ? ["", sql] : [sql, {}];
  const remake = members(db, every, { root, migrations, ...options });
  return { db, remake, s: catboat(db, options.secret, undefined, undefined, options) };
}

const started: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of started.splice(0)) await stop();
});

/** The app served until the test ends, with `more` routes: a page of someone's by their link, an agent at the door, and what a
 * visit answers. */
export function serve(s: Catboat, more: object = {}) {
  const server = Bun.serve({ port: 0, routes: { ...s.routes, ...more }, websocket: s.websocket });
  started.push(() => server.stop(true));
  const at = server.url.origin;
  return {
    server,
    at,
    page: (link: string) => pageBy(server, link),
    agent: (path: string) => agentAt(at + path),
    visit: async (path: string, method = "GET") => {
      const body = method === "POST" ? "{}" : undefined;
      return (await fetch(at + path, { method, body, redirect: "manual" })).status;
    },
  };
}

/** Peter (the first member) and Sam, whom he invited, each with their lists open; and Peter's list, open to him, with milk
 * on it. */
export async function friends(more?: (s: Catboat) => object) {
  const { db, s } = household();
  const app = serve(s, more?.(s));
  const peter = await app.page("foo");
  await peter.say({ open: "members" });
  await peter.say({ doc: "members", kind: "a-member", key: 1, fields: { name: "Peter" } });
  const invited = await peter.say({ doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const sam = await app.page(invited.fields!.path.slice(4));
  await peter.next(); // Sam is here
  peter.send({ open: "lists" });
  sam.send({ open: "lists" });
  const made = await peter.say({ doc: "lists", kind: "a-list", fields: { name: "Shopping" } });
  const doc = `list/${made.key}`;
  await peter.say({ open: doc });
  const milk = await peter.say({ doc, kind: "an-item", fields: { text: "milk" } });
  return { ...app, db, s, peter, sam, samId: invited.key!, made, doc, milk };
}

/** An agent at the door, by the whole address of it. */
export function agentAt(url: string) {
  const rpc = async (method: string, params: object = {}) =>
    (await fetch(url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json();
  return {
    rpc,
    async call(name: string, args: object = {}) {
      const { result } = await rpc("tools/call", { name, arguments: args });
      const text = result.content[0].text;
      return result.isError ? { no: text } : name === "read_instructions" ? text : JSON.parse(text);
    },
  };
}
