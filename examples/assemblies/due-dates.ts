// Proposes one change (due dates) to an existing Lists installation via `write(door)`.
import { callTool, instructions, words } from "./as-code.ts";

export function dueDates(code: Record<string, string>) {
  const topics = words(code["instructions.sql"]);
  if (!topics.some(([name]) => name === "lists") || code["due.sql"])
    throw new Error("Expected Lists without due dates");
  function extend(file: string, changes: [string, string][]) {
    let source = code[file];
    for (const [anchor, replacement] of changes) {
      if (!source?.includes(anchor)) throw new Error(`Review ${file} before adding due dates`);
      source = source.replaceAll(anchor, replacement);
    }
    return source!;
  }
  return {
    says: "Give an item a due date. Read upcoming and overdue items together through the due doc.",
    code: {
      "due.migration.sql": `alter table item add column due text
  constraint "Use a real date in YYYY-MM-DD form"
  check (due is null or (due >= '0001-01-01' and date(due, '+0 days') is due));`,
      "lists.sql": extend("lists.sql", [
        ["'file', i.file", "'file', i.file, 'due', i.due"],
        ["item (list, text, file)", "item (list, text, file, due)"],
        ["'file' from doc_list", "'file', new.fields ->> 'due' from doc_list"],
        ["file = new.fields ->> 'file'", "file = new.fields ->> 'file', due = new.fields ->> 'due'"],
        [
          "or file is not new.fields ->> 'file'",
          "or file is not new.fields ->> 'file' or due is not new.fields ->> 'due'",
        ],
      ]),
      "due.sql": `create view doc_due (who, doc, kind, key, fields) as
select a.who, 'due', 'a-deadline', i.id, json_object('list', i.list, 'text', i.text, 'due', i.due)
from asks a join sees s on s.who = a.member join item i on i.list = s.list
where i.due is not null and i.done = 0 order by i.due, i.id;`,
      "an-item.js": extend("an-item.js", [
        [
          '<button part="does attach"',
          '<input part="due" type="date" aria-label="Due date" /><button part="does attach"',
        ],
        [
          "super(display);",
          `super(display);
    const due = this.$("due");
    due.addEventListener("change", () => this.write({ due: due.value || null }));`,
        ],
        [
          "render() {",
          `render() {
    const due = this.$("due");
    const date = this.field("due") ?? "";
    if (due.value !== date) due.value = date;`,
        ],
      ]),
      "instructions.sql": instructions([
        ...topics,
        [
          "due-dates",
          "Read due for unfinished dated items across your lists. Edit an-item with the same key in list/<list>. Set due to YYYY-MM-DD or null to clear it.",
        ],
      ]),
    },
  };
}

export async function write(door: string) {
  const rows = JSON.parse(await callTool(door, "read_doc", { doc: "code" })) as {
    key: string;
    fields: { code: string };
  }[];
  const fields = dueDates(Object.fromEntries(rows.map((row) => [row.key, row.fields.code])));
  return callTool(door, "add_thing", { doc: "assemblies", kind: "an-assembly", fields });
}
