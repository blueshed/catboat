// Aisles, as one change on a blank page that has lists (`feedback/things-in-things.md`): an aisle is a thing of
// a list's, and it holds its items. A step makes the table and an item's key to it; lists' SQL says each aisle
// in a list's document, holding its items, and lets an item be put in an aisle by its name; an element draws an
// aisle with its name and a slot; an item says its aisle in a field beside it, where it is put in one; and a
// look. An item in no aisle stands in the list as it did.

/** Put in, beside what is there: and what isn't there, said. */
const at = (what: string) => (text: string, where: string, put: string) => {
  if (!text.includes(where)) throw new Error(`${what} has no ${JSON.stringify(where)} for aisles to go by`);
  return text.replace(where, put);
};

/** The change, from lists' SQL and its item's element, as they are everyone's now. */
export function aisles(lists: string, item: string) {
  // an item says the name of its aisle, as a row of its own and held in its aisle alike
  const said = "json_object('text', i.text, 'done', i.done, 'file', i.file";
  const aisle = `${said}, 'aisle', (select name from aisle where id = i.aisle)`;
  let sql = at("lists' SQL")(lists, said, aisle);
  // an aisle, holding its items, in its list's document; an item is still a row of its own, so it is written
  // where it stands, and the page shows it in its aisle
  sql = at("lists' SQL")(
    sql,
    "union all\nselect a.who, 'list/' || h.list, 'a-share'",
    `union all
select a.who, 'list/' || x.list, 'an-aisle', x.id, json_object('name', x.name, 'items', json((
    select json_group_array(json_object('kind', 'an-item', 'id', i.id,
      'body', ${aisle})))
    from (select * from item where aisle = x.id order by id) i)))
  from asks a join sees s on s.who = a.member join aisle x on x.list = s.list
  -- an aisle is said while it holds something: emptied, it stands by, to be named again
  where exists (select 1 from item where aisle = x.id)
union all
select a.who, 'list/' || h.list, 'a-share'`,
  );
  // a list deleted takes its aisles too
  sql = at("lists' SQL")(
    sql,
    "  delete from item where list = old.id;\n",
    "  delete from item where list = old.id;\n  delete from aisle where list = old.id;\n",
  );
  sql = sql.concat(`

-- An item is put in an aisle by the aisle's name, which makes it if its list has none of that name; named
-- nothing, it is in none.
drop trigger if exists aisle_item;
create trigger aisle_item instead of update on document when new.kind = 'an-item' and new.body ->> 'aisle' is not null
begin
  insert into aisle (list, name)
    select i.list, trim(new.body ->> 'aisle') from item i
    where i.id = old.id and trim(new.body ->> 'aisle') <> ''
      and not exists (select 1 from aisle where list = i.list and name = trim(new.body ->> 'aisle'));
  update item set aisle = (select id from aisle where list = item.list and name = trim(new.body ->> 'aisle'))
    where id = old.id and aisle is not (select id from aisle where list = item.list and name = trim(new.body ->> 'aisle'));
end;

-- An aisle is named where it stands.
drop trigger if exists name_aisle;
create trigger name_aisle instead of update on document when new.kind = 'an-aisle' begin
  update aisle set name = trim(new.body ->> 'name') where id = old.id and name is not trim(new.body ->> 'name');
end;
`);
  return {
    says: "A list has aisles, and an aisle holds its items: an item is put in one by its name.",
    code: {
      "aisles.step.sql": `create table aisle (
  id integer primary key,
  list integer references list,
  name constraint "an aisle needs a name" check (name is not null and trim(name) <> '')
);
alter table item add column aisle integer references aisle;`,
      "lists.sql": sql,
      // an item's aisle, written beside it: a name puts it in that aisle, and nothing takes it out
      "an-item.js": [
        [
          '<button part="does attach"',
          '<input part="name aisle" placeholder="Aisle" aria-label="Its aisle" /><button part="does attach"',
        ],
        [
          'static observedAttributes = ["text", "done", "file"];',
          'static observedAttributes = ["text", "done", "file", "aisle"];',
        ],
        ["super(display);", 'super(display);\n    this.names(this.$("aisle"), "aisle", true);'],
        [
          "attributeChangedCallback() {",
          'attributeChangedCallback() {\n    this.named(this.$("aisle"), true, "aisle");',
        ],
      ].reduce((code, [where, put]) => at("lists' item")(code, where!, put!), item),
      "an-aisle.js": `const { Thing, define, template } = lightsail;
const display = template(\`<input part="name" aria-label="Aisle" /><slot></slot>\`);
/** An aisle: its name, written where it stands, and the items it holds. */
define("an-aisle", class extends Thing {
  static observedAttributes = ["name"];
  constructor() {
    super(display);
    this.names(this.$("name"));
  }
  attributeChangedCallback() {
    this.named(this.$("name"), true);
  }
});`,
      "aisles.css": `/* an aisle: its name over the items it holds */
an-aisle {
  order: 1;
  flex-direction: column;
  align-items: stretch;
  padding-inline: 0;
}
/* an item's aisle, beside it: quiet until it is written in */
an-item::part(aisle) {
  font-size: 0.8rem;
  opacity: 0.6;
  margin-inline-start: auto;
}
an-item::part(aisle):focus {
  opacity: 1;
}
an-aisle::part(name) {
  font-size: 0.8rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  opacity: 0.7;
  padding-inline: 0.5rem;
}`,
    },
  };
}

/** Write aisles in, as an agent would, through the door of an agent's link: lists' SQL read from the store as
 * it is now, and aisles proposed as one change beside it. Answers what the door says. */
export async function write(door: string) {
  const call = async (name: string, args: object) => {
    const res = await fetch(door, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  };
  const views = JSON.parse(await call("read_doc", { doc: "views" })) as { id: string; body: { code?: string } }[];
  const [lists, item] = ["lists.sql", "an-item.js"].map((id) => views.find((v) => v.id === id)?.body.code);
  if (!lists || !item)
    throw new Error("there are no lists to put aisles in: write lists first (bun run blank:lists <door>)");
  return call("add_thing", { doc: "drafts", kind: "a-draft", body: aisles(lists, item) });
}
