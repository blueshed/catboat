// Aisles, as one change on a blank page that has lists (`feedback/things-in-things.md`): an aisle is a thing of
// a list's, and it holds its items. A step makes the table and an item's key to it; lists' SQL says each aisle
// in a list's document, holding its items, and lets an item be put in an aisle by its name; an element draws an
// aisle with its name and a slot; and a look. An item in no aisle stands in the list as it did.

/** The change, from the lists' SQL that is everyone's now. */
export function aisles(lists: string) {
  /** Put in, beside what is there: and what isn't there, said. */
  const at = (sql: string, where: string, put: string) => {
    if (!sql.includes(where)) throw new Error(`lists' SQL has no ${JSON.stringify(where)} for aisles to go by`);
    return sql.replace(where, put);
  };
  let sql = lists;
  // an aisle, holding its items, in its list's document; an item is still a row of its own, so it is written
  // where it stands, and the page shows it in its aisle
  sql = at(
    sql,
    "union all\nselect a.who, 'list/' || h.list, 'a-share'",
    `union all
select a.who, 'list/' || x.list, 'an-aisle', x.id, json_object('name', x.name, 'items', json((
    select json_group_array(json_object('kind', 'an-item', 'id', i.id,
      'body', json_object('text', i.text, 'done', i.done, 'file', i.file)))
    from (select * from item where aisle = x.id order by id) i)))
  from asks a join sees s on s.who = a.member join aisle x on x.list = s.list
union all
select a.who, 'list/' || h.list, 'a-share'`,
  );
  // a list deleted takes its aisles too
  sql = at(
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
  flex-direction: column;
  align-items: stretch;
  padding-inline: 0;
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
