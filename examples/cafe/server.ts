import { Database } from "bun:sqlite";

import { lightsail } from "lightsail";
import { door } from "lightsail/door";
import { forward, has } from "lightsail/forward";
import { members } from "lightsail/members";

import sql from "./cafe.sql" with { type: "text" };
import page from "./index.html";
import orderPage from "./order.html";

const words = `The café: front of house, kitchen, and each customer's own order.

- \`menu\` (front of house and kitchen): dishes (a-dish: name; price in whole pence; count, where 0 is 86'd). Both roles add, rename, reprice, set count, or remove dishes not on an active order.
- \`orders\` (front of house): active orders (an-order: label, status, total, dishes, path — the customer's link). Add one to open an order.
- \`order/<id>\` (front of house): one order itself (the-order: label, status, total, path; edit \`label\` or \`status\`, never both; status moves \`open\` -> \`in\` -> [kitchen] -> \`run\` -> \`paid\`, or \`void\` before fired) and its lines (an-order-line: dish, name, qty, price, subtotal).
- \`kitchen\` (kitchen): tickets rung in, fired, or up (a-ticket: label, status) and their lines (a-ticket-line: ticket, name, qty).
- \`members\`: staff (a-member: name, front, kitchen, by, me, yours, path) and your own agent links (a-link: name, path). Front of house invites.

Worked calls:
- Add a dish: \`add_thing {"doc": "menu", "kind": "a-dish", "fields": {"name": "Croissant", "price": 320, "count": 6}}\`.
- Open an order: \`add_thing {"doc": "orders", "kind": "an-order", "fields": {"label": "Window"}}\`.
- Put a dish on it: \`add_thing {"doc": "order/1", "kind": "an-order-line", "fields": {"dish": 1, "qty": 2}}\`.
- Ring it in: \`edit_thing {"doc": "order/1", "kind": "the-order", "key": 1, "fields": {"status": "in"}}\`.
- Fire / bump (kitchen): \`edit_thing {"doc": "kitchen", "kind": "a-ticket", "key": 1, "fields": {"status": "fired"}}\` then \`"up"\`.

An agent stands for the member who made its link: it sees and does what they may, but it is told no link, doesn't invite, names and removes no member, and doesn't make or change links.`;

/** The first member's link is ROOT_TOKEN: `foo` on your own machine, and it must be said anywhere else.
 * LINK_KEY, if it is said, is what links are sealed with in the store: unsaid, they are kept as they are. */
export const dev = process.env.NODE_ENV !== "production";
export const ROOT = process.env.ROOT_TOKEN ?? (dev ? "foo" : "");
export const SECRET = process.env.LINK_KEY ?? "";

export function cafe(
  file = process.env.CAFE ?? `${import.meta.dir}/cafe.sqlite`,
  port = Number(process.env.PORT ?? 3450),
  root = ROOT,
  secret = SECRET,
) {
  const db = new Database(file);
  db.run(`pragma foreign_keys = on; pragma journal_mode = wal; pragma busy_timeout = 5000`);
  // a store from when the café's members were its own: their roles in columns of their own, their links by
  // `member`, and a customer's link kept as it is. Each keeps their role and their link
  forward(db)("members are lightsail's", () => {
    if (!has(db, "member", "front")) return;
    db.run(`
      drop view if exists docs; drop view if exists an_order; drop view if exists asks; drop view if exists link;
      create table member_now (
        id integer primary key,
        name unique constraint "a member needs a name" check (name is not null and trim(name) <> ''),
        inviter integer references member,
        agent integer default 0,
        said default '{}'
      );
      insert into member_now (id, name, inviter, said)
        select id, name, inviter, json_object('front', front, 'kitchen', kitchen) from member;
      drop table member;
      alter table member_now rename to member;
      drop index if exists member_link_member;
      drop index if exists member_link_own;
      alter table member_link rename column member to who;
    `);
  });
  // the first member is front of house
  members(db, sql, { secret, root, said: { front: 1 } });
  // a secret said (now, or for the first time): a customer's link is sealed where it stands, as a member's is
  if (secret) {
    db.run(`update orders set token = seal(token) where token not like 'sealed.%'`);
    // and each must open with this secret, as a member's must: a start that would leave customers out says so
    const { lost } = db
      .query<{ lost: number }, []>(`select count(*) lost from orders where unseal(token) is null`)
      .get()!;
    if (lost) throw new Error(`LINK_KEY isn't the secret ${lost} of this store's orders' links were sealed with.`);
  }
  const s = lightsail(db, secret);

  const server = Bun.serve({
    port,
    routes: {
      ...s.page("/", page, { fresh: dev }),
      ...s.page("/order", orderPage, { fresh: dev, carried: true }),
      ...s.routes,
      "/mcp/:link": door(s, words),
    },
    websocket: s.websocket,
  });
  return { db, server };
}
