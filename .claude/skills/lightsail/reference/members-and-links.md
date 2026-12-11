# Who's in, links and the door

## Contents

- [The members](#the-members)
- [Members as the app's own people](#members-as-the-apps-own-people)
- [Other links](#other-links)
- [Sealed links](#sealed-links)
- [Agents](#agents)
- [The door's words](#the-doors-words)

Shown working in `examples/northwind/northwind.sql` (`staff`, `us`, `link`, `skill`), `src/members.sql` and
`src/members.rules.sql`.

## The members

`members(db, sql, { key, root, said })` puts lightsail's trust network around the app's SQL. `src/members.sql`
runs before it (the tables, `link`, `asks` and the `members` doc). `src/members.rules.sql` runs after it
(invite, rename, replace a link, remove).

- The first member is `member.id = 1`, named `Root` until renamed. Their link is `root`. It must not be empty.
- `asks (who, member, agent)` says who asks for which member: a member for themself, an agent for the member whose
  link it has.
- The `members` doc holds an `a-member` for each member: `name`, `by` (who invited them), `me` (1 on your own
  row), `yours` (1 if you may remove them), `colour`, `agent`, and `path` (their link, said to them and to whoever
  invited them).
- An app whose people are its members (lists) needs nothing more.
- What goes with a member who is removed is a trigger `before delete on member`. In lists, their lists move up to
  whoever invited them.
- What an invitation said is kept in `member.said`, for the app to use. The café reads a member's roles from it
  (`said ->> 'front'`).

## Members as the app's own people

- Map a member to a person by name: Northwind's `staff` view says a member is the employee of that name.
- Put a trigger on `member` that refuses a name that isn't one (`member_employee`). Who may invite whom is that
  trigger's too: "you invite only those below you".
- Northwind's server renames the first member, so they are the VP:
  `update member set name = … where id = 1 and name = 'Root'`.

## Other links

An app's own link (a customer's, a guest's) belongs to a who that isn't a member:

- Give its table a `token` column: `token unique default (seal(lower(hex(randomblob(16)))))`.
- Make `link` again (after `drop view if exists link`), with its own rows added:

```sql
create view link (token, who, label) as
select token, who, label from member_links
union all
select token, 'customer/' || id, null from customer;
```

- Its who is `customer/VINET`. Give it docs of its own (Northwind's `customer`), and a page that carries its
  link (`carried: true`).
- Say a link with `unseal(token)`: `'/customer?link=' || unseal(c.token)`.
- Tell an agent no link: `'path', iif(u.who glob 'agent/*', null, …)`.
- `s.who(link)` asks whose a person's or a customer's link is. `s.who(link, true)` asks for an agent's link. Each
  kind of link opens only its own way in.

## Sealed links

Give a secret (lists reads `LINK_KEY`) to keep links sealed: `members(db, sql, { key, root })` and
`lightsail(db, key)`, with the same secret (`key` in the code, todo 91). Then a copy of the store, without the
secret, opens nothing.

- `seal()` and `unseal()` are SQL functions with or without a secret. With no secret, they give back what they are given.
- Once a store is sealed, every start needs that secret.

## Agents

- A member makes a link for an agent: an `a-link` added to `members`. Its who is `agent/<id>`. It sees and does
  what its member may, but it is told no link and can't make one.
- A link for an agent may end: `until`, a moment such as `2027-01-31T00:00:00Z`.
- An invitation that says `agent` makes an agent that is a member itself. Its own link opens the door.

## The door's words

An agent comes in at `/mcp/<link>`. It reads `read_skill` first: the door's own words (`src/door.md`), then the
app's, in two parts.

1. **For whom it works**: the app's `skill` doc, each thing's `text` in the view's order. It is read as the
   agent's who (`agent/<id>`), so join `us` or `asks`, as every branch does. Northwind's says whom you work for, who
   they report to, who is below them with their orders, and the tasks only they may do, as worked calls:

   ```sql
   select u.who, 'skill', 'a-word', 2, json_object('text', '**Keep products.** `edit_thing` a `the-product` …')
   from us u where u.boss
   ```

2. **For everyone**: the `words` in `door(s, words)`, the app's `.md` (`examples/northwind/northwind.md`): a table
   of its docs and what leads to what, its numbers (cents, whole percents, what a total is), each task as a
   worked call, and each refusal with what to do about it.

Write practical help: what to call, with what, and what it answers. The door's verbs are `list_docs`, `read_doc`,
`add_thing`, `edit_thing` and `remove_thing`, and `file_path` where the app keeps files.
