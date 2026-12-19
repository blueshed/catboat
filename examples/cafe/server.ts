import { app, database, dev } from "catboat/app";
import { fileTables, folder, type Store } from "catboat/files";
import { forward, has } from "catboat/forward";

import sql from "./cafe.sql" with { type: "text" };
import tables from "./cafe.tables.sql" with { type: "text" };
import page from "./index.html";
import orderPage from "./order.html";

const words = `The café: front of house, kitchen, and each customer's own order.

- \`menu\` (front of house and kitchen): dishes (a-dish: name; price in whole pence; count, where 0 is 86'd). Both roles add, rename, reprice, set count, or remove dishes not on an active order.
- \`orders\` (front of house): active orders (an-order: label, status, total, dishes, path — the customer's link). Add one to open an order.
- \`order/<id>\` (front of house): one order itself (the-order: label, status, total, path; edit \`label\` or \`status\`, never both; status moves \`open\` -> \`in\` -> [kitchen] -> \`run\` -> \`paid\`, or \`void\` before fired) and its lines (an-order-line: dish, name, qty, price, subtotal).
- \`kitchen\` (kitchen): tickets rung in, fired, or up (a-ticket: label, status) and their lines (a-ticket-line: ticket, name, qty).
- \`brochure\` (staff read, front of house write; files downloadable publicly via \`?doc=brochure\`): named public downloads (a-brochure: name, file). Upload a file via \`file_path\` first, then add or remove entries.
- \`members\`: staff (a-member: name, front, kitchen, by, me, yours, path) and your own agent links (a-link: name, path). Front of house invites.

Worked calls:
- Add a dish: \`add_thing {"doc": "menu", "kind": "a-dish", "fields": {"name": "Croissant", "price": 320, "count": 6}}\`.
- Open an order: \`add_thing {"doc": "orders", "kind": "an-order", "fields": {"label": "Window"}}\`.
- Put a dish on it: \`add_thing {"doc": "order/1", "kind": "an-order-line", "fields": {"dish": 1, "qty": 2}}\`.
- Ring it in: \`edit_thing {"doc": "order/1", "kind": "the-order", "key": 1, "fields": {"status": "in"}}\`.
- Fire / bump (kitchen): \`edit_thing {"doc": "kitchen", "kind": "a-ticket", "key": 1, "fields": {"status": "fired"}}\` then \`"up"\`.

An agent stands for the member who made its link: it sees and does what they may, but it is told no link, doesn't invite, names and removes no member, and doesn't make or change links.`;

export function cafe(
  file = process.env.CAFE ?? `${import.meta.dir}/cafe.sqlite`,
  port = Number(process.env.PORT ?? 3450),
  root?: string,
  secret?: string,
  kept: Store = folder(process.env.FILES ?? `${import.meta.dir}/files`),
) {
  const db = database(file);
  fileTables(db);
  const step = forward(db);
  // a store from when the café's members were its own: their roles in columns of their own, their links by
  // `member`, and a customer's link kept as it is. Each keeps their role and their link
  step("members are catboat's", () => {
    if (!has(db, "member", "front")) return;
    // every view goes, whatever it was (each is made again at the start): a rename checks them all
    for (const { name } of db.query<{ name: string }, []>(`select name from sqlite_master where type = 'view'`).all())
      db.run(`drop view "${name}"`);
    db.run(`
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
  step("cafe tables", () => {
    db.run(tables);
  });
  step("cafe brochure", () => {
    db.run(tables);
  });
  // the first member is front of house
  const { s } = app(db, sql, { root, secret, owner: { front: 1 }, files: kept, mcp: words });

  const server = Bun.serve({
    port,
    routes: {
      ...s.page("/", page, { fresh: dev }),
      ...s.page("/order", orderPage, { fresh: dev, guest: true }),
      ...s.routes,
    },
    websocket: s.websocket,
  });
  return { db, server };
}
