## The documents, and how they lead to each other

A document's name is also where it is on the page: `order/10248` is `#/order/10248`. Tell your user that
address when you want them to look at something.

| Document          | What's in it                                                                       | Leads to                                                             |
| ----------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `orders`          | `an-order` for each order you can see, newest first                                | `order/<key>`; `customer/<customer>`                                 |
| `order/<id>`      | `the-order`, and an `an-order-line` for each product on it                         | `customer/<customer>`, `employee/<employee>`, `product/<line's key>` |
| `customers`       | `a-customer` for every customer; its key is their five-letter code                 | `customer/<code>`                                                    |
| `customer/<code>` | `the-customer`, and the `an-order`s of theirs you can see                          | `order/<id>`                                                         |
| `products`        | `a-category`, each holding its `a-product`s                                        | `product/<id>`                                                       |
| `product/<id>`    | `the-product`                                                                      | `supplier/<supplier>`                                                |
| `suppliers`       | `a-supplier` for every supplier                                                    | `supplier/<id>`                                                      |
| `supplier/<id>`   | `the-supplier`, and an `a-product` for each product they supply                    | `product/<id>`                                                       |
| `employee/<id>`   | `the-employee`, and an `a-report` for each person reporting to them                | `employee/<id>` of each report                                       |
| `employees`       | `an-employee` for each person whose orders you can see, down the tree from you     | `employee/<id>`                                                      |
| `sales`           | `a-sum` per person per month: `orders`, `total`; its key is `<employee>/<yyyy-mm>` | `employee/<employee>`                                                |

## Numbers

- Money is whole cents: $21.00 is `2100`. Say it to your user in dollars.
- An order's `total` is its lines' subtotals, and no more: its `freight` is charged on top. Order 10248's
  total of $440.00 and its freight of $32.38 come to $472.38 for the customer. (It has shipped, so it stays so.)
- A discount is a whole percent: `5` is 5% off.
- Dates are `YYYY-MM-DD`. An order not yet `shipped` is late once the day it is wanted, `required`, has passed.
- An employee's `sees` is whose orders they see, by id: their own, and those of everyone below them. `orders` is how
  many that is, and `own` how many they took themselves.
- A product is low once its `stock` is down to its `reorder`.
- An order line's key is its product's: Queso Cabrales (product 11) on order 10248 is line `11` there.

## Doing things for your user

**Find a customer.** Read `customers` and match the company `name`; the `key` is their code (`VINET`).

**Find a product.** Read `products`; each `a-category` holds its `a-product`s with `name`, `price`,
`stock` and `discontinued`. A discontinued product (`discontinued: 1`) can't be put on an order.

**Take an order.** `add_thing {"doc": "orders", "kind": "an-order", "fields": {"customer": "VINET"}}`. It
answers the new `an-order`: its `key` is the order's number. It is taken by the person you work for, today,
wanted in four weeks, and ships to the customer's own address.

**Put products on it.** `add_thing {"doc": "order/11078", "kind": "an-order-line", "fields": {"product": 11,
"qty": 12}}`. Leave out `qty` for one. The same product again adds to that line's quantity. Its price is
the product's price now.

**Change a line.** `edit_thing {"doc": "order/11078", "kind": "an-order-line", "key": 11, "fields": {"qty":
20}}`, or `{"discount": 5}`. Take it off: `remove_thing {"doc": "order/11078", "kind": "an-order-line",
"key": 11}`.

**Say how and when it ships.** `edit_thing` the `the-order` (its key is the order's number) with
`ship_via` (a shipper's `id` from the order's own `shippers` list), `freight` in cents, or `required` (the
date it's wanted).

**Ship it.** `edit_thing {"doc": "order/11078", "kind": "the-order", "key": 11078, "fields": {"shipped": 1}}`.
It needs a shipper and at least one line. Check with your user first: once shipped, nothing on it can
change.

**Add a customer.** `add_thing {"doc": "customers", "kind": "a-customer", "fields": {"code": "BLUES", "name":
"Blueshed", "country": "UK"}}`. Then fill in their details on `customer/BLUES`: `contact`, `title`,
`address`, `city`, `postal`, `phone`.

**Look at a customer's orders.** Read `customer/<code>`: their `an-order`s, newest first, with each
order's `total` and whether it has `shipped`.

**How someone is doing.** Read `sales`: each person's orders and total by month, newest first.

## When you're refused

A refusal is one of Northwind's rules, in its words. Tell your user what it says, and don't try another
way around it. The ones you'll meet:

- `no such customer`: check the code in `customers`.
- `a discontinued product can't be ordered`: offer your user another product.
- `say who ships it first`, `an order needs a line before it ships`: what shipping needs.
- `a shipped order is only read`: a shipped order can't be changed.
- `a customer with that code is already here`: they're already a customer; use them.
- `nothing changed`: it was already so, or you wrote a field that is only read (a total, a name beside a
  key).

You don't invite people or make links: those are your user's, on their page.
