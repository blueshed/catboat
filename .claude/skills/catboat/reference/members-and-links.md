# Members, sign-in links and the MCP endpoint

## Contents

- [The members](#the-members)
- [Members as the app's own people](#members-as-the-apps-own-people)
- [Other links](#other-links)
- [Encrypted links](#encrypted-links)
- [Agents](#agents)
- [The MCP endpoint's instructions](#the-mcp-endpoints-instructions)

Shown working in `examples/northwind/northwind.migration.sql` (`staff`, `us`, `link`, `doc_instructions`). catboat's own SQL for
it is `src/members/members.sql` and `src/members/members.rules.sql`, and `asks` in `src/members/members.ts`.

## The members

`app()` puts catboat's trust network round every app. Its rules, and the fields of its doc `members`, are `docs/guide.md`'s
(The trust network). An app whose people are its members, as lists, needs nothing more. What an app may add:

- What goes with a member who is removed is a trigger `before delete on member`. In lists, their lists move up to whoever
  invited them.
- A member's row is `catboat/a-member`, in `<the-members>` or in the page's own `<catboat-doc doc="members">`. Every person is
  shown each member's link: their name copies it, and the button beside it shows a person's as a QR code for a phone to scan,
  and copies an agent's address. An invitation past its end has `ended`, and its `path` is null: neither is offered, and
  ↻ gives them another, where they are yours to remove. Two attributes of
  that doc's element are for the app: `data-asks`, the question before one is removed (`{name}` is theirs; lists' says where
  their lists go), and `data-roles`, the fields shown by name beside theirs where they say 1 (the café's `front kitchen`).
- What an invitation said is kept in `member.said`, for the app to read. The café keeps a member's roles so
  (`said ->> 'front'`). The first member has no invitation, and theirs is `app`'s `owner`.
- More fields in the doc `members`: a `doc_members` of your own, from the view `members` ([the query](query.md#members)).

## Members as the app's own people

- Map a member to a person by name: Northwind's `staff` view says a member is the employee of that name.
- Put a trigger on `member` that refuses a name that isn't one (`member_employee`). It says who may invite whom too: "you
  invite only those below you".
- Name the owner in the migration of first rows, as Northwind's server does: `update member set name = … where id = 1 and
  name = 'Root'`.

## Other links

An app's own link, a customer's or a guest's, belongs to a who that isn't a member:

- Give its table a `token` column, filled in the trigger that adds the row: `encrypt(lower(hex(randomblob(16))))`.
- Define `link (token, who, agent)`, with the members' and yours. `agent` is 0 for a guest's, so that it never opens the MCP
  endpoint:

```sql
create view link (token, who, agent) as
select token, who, agent from member_links
union all
select token, 'customer/' || id, 0 from customer;
```

- Its who is then `customer/VINET`. Give it docs of its own (Northwind's `customer`), and a page that its link opens
  (`guest: true`, [the server](server.md#pages)).
- Say a link with `decrypt(token)`: `'/customer?link=' || decrypt(c.token)`.
- Tell an agent no link, by asking `agent`: `'path', iif(u.agent, null, …)`.
- `await s.whoHas(link)` answers whose a person's or a customer's link is, or null, and `await s.whoHas(link, true)` whose an
  agent's is. `await s.whoOf(req)` answers who a request comes in as.

## Encrypted links

Set `LINK_KEY`, long and unguessable, and keep it where the database isn't. A copy of the database then opens nothing without
it.

- `encrypt()` and `decrypt()` are SQL functions with or without a secret. With none, they give back what they are given. So
  write them from the start, and a secret can be set later. They are catboat's: another program (`sqlite3`) can't read a
  migration's view that says one.
- The first start with a secret encrypts every link that the `link` view says, in its own table: the members', and the app's.
  From then on, a link written to one of those tables without `encrypt` is refused.
- Once set it is needed at every start, and can't be changed: a start without it, or with another, stops and says so.
- **On PostgreSQL** there is no `encrypt()` or `decrypt()` in SQL, as the secret is never sent there. catboat encrypts the
  members' links itself. An app's own link that a trigger makes opens nothing until the next start encrypts it, and no view can
  say it. So where `LINK_KEY` is set, make those in the server: `sealer(secret)`, from `catboat/seal`, gives `seal(token)`, to
  write with `s.store.mutate`, and `unseal`. A database moved from SQLite keeps the same `LINK_KEY`.

## Agents

- A member makes a link for an agent: an `a-link` added to `members`. Its who is `agent/<id>`. It sees and does what its member
  may, but is told no link and makes none (`docs/guide.md`, The trust network).
- Where the app has compute, an agent reads and writes its member's `cells`. A credential's value is given by the member alone,
  at their own page.

## The MCP endpoint's instructions

An agent calls `read_instructions` first. It is told catboat's own (`src/mcp/door.md`), and then the app's, in two parts:

1. **For whom it works**: the app's doc `instructions` (`doc_instructions`), the `text` of each thing, in order. It is read as
   the agent's own who (`agent/<id>`), so join `asks`, or a view made from it. Northwind's says whom you work for, who they
   report to, who is below them with their orders, and the tasks only they may do, as worked calls:

   ```sql
   select u.who, 'instructions', 'a-word', 2, json_object('text', '**Keep products.** `edit_thing` a `the-product` …')
   from us u where u.boss
   ```

2. **For everyone**: `mcp: words`, the app's `.md` (`examples/northwind/northwind.md`): a table of its docs and what leads to
   what, its numbers (cents, whole percents, what a total is), each task as a worked call, and each refusal with what to do about
   it.

Say what to call, with what, and what it answers. The verbs are `list_docs`, `read_doc`, `add_thing`, `edit_thing` and
`remove_thing`, and `file_path` where the app keeps files.
