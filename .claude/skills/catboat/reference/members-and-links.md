# Members, sign-in links and the MCP endpoint

## Contents

- [The members](#the-members)
- [Members as the app's own people](#members-as-the-apps-own-people)
- [Other links](#other-links)
- [Encrypted links](#encrypted-links)
- [Agents](#agents)
- [The MCP endpoint's instructions](#the-mcp-endpoints-instructions)

Shown working in `examples/northwind/northwind.sql` (`staff`, `us`, `link`, `skill`), `src/members.sql` and
`src/members.rules.sql`.

## The members

`members(db, sql, { secret, root, said })` puts catboat's trust network around the app's SQL: how it works, its
rules and its doc's fields, are `docs/guide.md`'s (The trust network). `root`, the owner's sign-in token, must not be
empty. An app whose people are its members (lists) needs nothing more; what an app adds is here.
- What goes with a member who is removed is a trigger `before delete on member`. In lists, their lists move up to
  whoever invited them.
- A member's row is `catboat/a-member`, in `<the-members>` or in the page's own `<catboat-doc doc="members">`.
  What the app's rows say of their own is said on that doc: `data-asks`, the question before one is removed
  (`{name}` is theirs; lists' says where their lists go), and `data-roles`, the fields shown by name beside theirs
  where they say 1 (the café's `front kitchen`).
- What an invitation said is kept in `member.said`, for the app to use. The café reads a member's roles from it
  (`said ->> 'front'`).

## Members as the app's own people

- Map a member to a person by name: Northwind's `staff` view says a member is the employee of that name.
- Put a trigger on `member` that refuses a name that isn't one (`member_employee`). Who may invite whom is that
  trigger's too: "you invite only those below you".
- Northwind's server renames the owner, so they are the VP:
  `update member set name = … where id = 1 and name = 'Root'`.

## Other links

An app's own link (a customer's, a guest's) belongs to a who that isn't a member:

- Give its table a `token` column, and encrypt it when inserting in the trigger:
  `encrypt(lower(hex(randomblob(16))))` (in an encrypted database, temp triggers refuse plaintext writes to every table
  behind `link`).
- Define `link (token, who, agent)` in your SQL (no `drop view if exists link` needed — catboat defines the default
  `link` view last if your SQL didn't define one), with `agent = 0` for guest links so they never open `/mcp/:token`:

```sql
create view link (token, who, agent) as
select token, who, agent from member_links
union all
select token, 'customer/' || id, 0 from customer;
```

- Its who is `customer/VINET`. Give it docs of its own (Northwind's `customer`), and a guest page that carries its
  link (`guest: true`).
- Say a link with `decrypt(token)`: `'/customer?link=' || decrypt(c.token)`.
- Tell an agent no link by checking `agent`, never by pattern-matching `who`: `'path', iif(u.agent, null, …)`.
- No link is `anyone`'s, the who a public file is exposed to ([query](query.md#a-docs-view)): one said to be opens nothing.
- `s.who(link)` asks whose a person's or a customer's link is (`agent = 0`). `s.who(link, true)` asks for an agent's
  link (`agent = 1`). Each kind of link opens only its own way in.
- To rotate a member's or agent's link, write `{ replace: 1 }` (`path` is read-only).

## Encrypted links

Say a secret (`LINK_KEY`, which `app` reads) to keep links encrypted: `app(db, sql)` gives the members and catboat
the same one. Then a copy of the database, without the secret, opens nothing.

- `encrypt()` and `decrypt()` are SQL functions with or without a secret. With no secret, they give back what they are
  given, and `plain()` strips them when installing views and triggers so an unencrypted database stays plain SQLite.
- A secret said for the first time encrypts every link the `link` view returns, where it stands (its table's `token`):
  a member's, and the app's own. Temp triggers on every table read by `link` that carries a `token` column (never
  `catboat_session`) refuse unencrypted inserts or updates.
- Once a database is encrypted, every start needs that secret, and reports any link it doesn't open.
- **On PostgreSQL (`catboat/postgres`)**: `LINK_KEY` never leaves Bun (there are no SQL `encrypt()`/`decrypt()`
  functions in Postgres). `sealer(secret)` seals tokens in Bun before writing to `catboat_link` and unseals them on
  read, so a Postgres dump or SQL query never sees the key. Keep the same `LINK_KEY` when migrating from SQLite so
  sealed tokens stay valid.

## Agents

- A member makes a link for an agent: an `a-link` added to `members`. Its who is `agent/<id>`. It sees and does
  what its member may, but it is given no link and can't make one; what else holds for it is `docs/guide.md`'s.
- Where the app serves compute, an agent reads and writes its member's `cells` as any doc. A credential is never given
  through the MCP endpoint: the member gives it, and says whether it may post, at their own page (Credentials, in the avatar's panel), and an agent
  asks one checked by writing `{ "check": url }` on it in `credentials`.

## The MCP endpoint's instructions

An agent comes in at `/mcp/<token>`. It reads `read_instructions` first: the MCP endpoint's own instructions
(`src/door.md`), then the app's, in two.

1. **For whom it works**: the app's `instructions` doc (`doc_instructions`), each thing's `text` in the view's order. It is read as the
   agent's who (`agent/<id>`), so join `us` or `asks`, as every branch does. Northwind's says whom you work for, who
   they report to, who is below them with their orders, and the tasks only they may do, as worked calls:

   ```sql
   select u.who, 'instructions', 'a-word', 2, json_object('text', '**Keep products.** `edit_thing` a `the-product` …')
   from us u where u.boss
   ```

2. **For everyone**: the `words` in `mcp(s, words)`, the app's `.md` (`examples/northwind/northwind.md`): a table
   of its docs and what leads to what, its numbers (cents, whole percents, what a total is), each task as a
   worked call, and each refusal (validation error) with what to do about it.

Write practical help: what to call, with what, and what it answers. The MCP endpoint's verbs are `list_docs`,
`read_doc`, `add_thing`, `edit_thing` and `remove_thing`, and `file_path` where the app keeps files.
