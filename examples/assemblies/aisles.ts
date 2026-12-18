// Aisles, as one assembly on a blank page that has lists (a thing in a thing, `docs/spec.md`): an aisle is a thing of
// a list's, and it holds its items. A step makes the table and an item's key to it; lists' SQL says each aisle
// in a list's doc, holding its items, and lets an item be put in an aisle by its name; an element draws an
// aisle with its name and a slot; an item says its aisle in a field beside it, where it is put in one; and a
// look. An item in no aisle stands in the list as it did.

import { mergeInstructions } from "./as-code.ts";

/** Aisles' own code, each in its file (`aisles/`): the step that makes the table, the triggers put at
 * lists' SQL's end, an aisle's web component, and its look. What it changes of lists' own is changed here. */
const own = async (name: string) => (await Bun.file(new URL(`aisles/${name}`, import.meta.url)).text()).trimEnd();
const [STEP, END, AISLE, CSS] = await Promise.all(
  ["aisles.migration.sql", "lists-end.sql", "an-aisle.js", "aisles.css"].map(own),
);

const AISLES_MD = [
  "Aisles group items inside a list (`list/<id>`). Each item (`an-item`) carries an optional `aisle` field (the aisle's name).",
  '- Put an item in an aisle (creating the aisle in that list if needed): `edit_thing` the `an-item` with `{"aisle": "Produce"}`.',
  '- Take an item out of its aisle (ungroup it): `edit_thing` the `an-item` with `{"aisle": null}` or `{"aisle": ""}`.',
  "- An aisle (`an-aisle`) appears in `list/<id>` holding its items while at least one item belongs to it.",
].join("\n");

/** Put in, beside what is there: and what isn't there, said. */
const at = (what: string) => (text: string, where: string, put: string) => {
  if (!text.includes(where)) throw new Error(`${what} has no ${JSON.stringify(where)} for aisles to go by`);
  return text.replace(where, put);
};

/** The assembly, from lists' SQL and its item's element, as they are everyone's now. Written again (lists written
 * again over it, and aisles put back beside), its step has run already, on the tables as they stood: it is left out. */
export function aisles(lists: string, item: string, again = false, told = "") {
  // an item says the name of its aisle, as a row of its own and held in its aisle alike
  const said = "json_object('text', i.text, 'done', i.done, 'file', i.file";
  const aisle = `${said}, 'aisle', (select name from aisle where id = i.aisle)`;
  let sql = at("lists' SQL")(lists, said, aisle);
  // an aisle, holding its items, in its list's doc; an item is still a row of its own, so it is written
  // where it stands, and the page shows it in its aisle
  const loose = "  from asks a join sees s on s.who = a.member join item i on i.list = s.list";
  sql = at("lists' SQL")(
    sql,
    loose,
    `${loose}
union all
select a.who, 'list/' || x.list, 'an-aisle', x.id, json_object('name', x.name, 'items', json((
    select json_group_array(json_object('kind', 'an-item', 'key', i.id,
      'fields', ${aisle})))
    from (select * from item where aisle = x.id order by id) i)))
  from asks a join sees s on s.who = a.member join aisle x on x.list = s.list
  -- an aisle is said while it holds something: emptied, it stands by, to be named again
  where exists (select 1 from item where aisle = x.id)`,
  );
  // a list deleted takes its aisles too
  sql = at("lists' SQL")(
    sql,
    "  delete from item where list = old.key;\n",
    "  delete from item where list = old.key;\n  delete from aisle where list = old.key;\n",
  );
  sql = sql.concat(`\n\n${END}\n`);
  return {
    says: "A list has aisles, and an aisle holds its items: an item is put in one by its name.",
    code: {
      ...(again ? {} : { "aisles.migration.sql": STEP! }),
      "lists.sql": sql,
      // an item's aisle, written beside it: a name puts it in that aisle, and nothing takes it out
      "an-item.js": [
        [
          '<button part="does attach"',
          '<input part="name aisle" placeholder="Aisle" aria-label="Its aisle" /><button part="does attach"',
        ],
        ["super(display);", 'super(display);\n    this.setName(this.$("aisle"), "aisle", true);'],
        ["render() {", 'render() {\n    this.nameOf(this.$("aisle"), true, "aisle");'],
      ].reduce((code, [where, put]) => at("lists' item")(code, where!, put!), item),
      "an-aisle.js": AISLE!,
      "aisles.css": CSS!,
      ...(told ? { "instructions.sql": mergeInstructions(told, "aisles", AISLES_MD) } : {}),
    },
  };
}

/** Write aisles in, as an agent would, through the door of an agent's link: lists' SQL read from the store as
 * it is now, and aisles proposed as one assembly beside it. Answers what the door says. */
export async function write(door: string) {
  const call = async (name: string, args: object) => {
    const res = await fetch(door, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  };
  const code = JSON.parse(await call("read_doc", { doc: "code" })) as { key: string; fields: { code?: string } }[];
  const [lists, item, said] = ["lists.sql", "an-item.js", "instructions.sql"].map(
    (id) => code.find((v) => v.key === id)?.fields.code,
  );
  if (!lists || !item)
    throw new Error("there are no lists to put aisles in: write lists first (bun run blank:lists <door>)");
  const again = code.some((v) => v.key === "an-aisle.js");
  return call("add_thing", { doc: "assemblies", kind: "an-assembly", fields: aisles(lists, item, again, said ?? "") });
}
