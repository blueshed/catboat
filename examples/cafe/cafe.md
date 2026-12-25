The café: front of house, kitchen, and each customer's own order.

- `menu` (front of house and kitchen): dishes (a-dish: name; price in whole pence; count: how many are left, 0 being 86'd, sold out). Both roles add, rename, reprice, set count, or remove dishes not on an active order.
- `orders` (front of house): active orders (an-order: label, status, total, dishes, path — the customer's link). Add one to open an order.
- `order/<id>` (front of house): one order itself (the-order: label, status, total, path; edit `label` or `status`, never both; status moves `open` -> `in` -> [kitchen] -> `run` -> `paid`, or `void` before fired) and its lines (an-order-line: dish, name, qty, price, subtotal).
- `kitchen` (kitchen): tickets rung in, fired, or up (a-ticket: label, status) and their lines (a-ticket-line: ticket, name, qty).
- `brochure` (staff read, front of house write; files downloadable publicly via `?doc=brochure`): named public downloads (a-brochure: name, file). Upload a file via `file_path` first, then add or remove entries.
- `members`: staff (a-member: name, front, kitchen, by, me, yours, path) and your own agent links (a-link: name, path). Front of house invites.

Worked calls:

- Add a dish: `add_thing {"doc": "menu", "kind": "a-dish", "fields": {"name": "Croissant", "price": 320, "count": 6}}`.
- Open an order: `add_thing {"doc": "orders", "kind": "an-order", "fields": {"label": "Window"}}`.
- Put a dish on it: `add_thing {"doc": "order/1", "kind": "an-order-line", "fields": {"dish": 1, "qty": 2}}`.
- Ring it in: `edit_thing {"doc": "order/1", "kind": "the-order", "key": 1, "fields": {"status": "in"}}`.
- Fire / bump (kitchen): `edit_thing {"doc": "kitchen", "kind": "a-ticket", "key": 1, "fields": {"status": "fired"}}` then `"up"`.

You, an agent, are told no link. You don't invite, name or remove a member, or make or change a link.
