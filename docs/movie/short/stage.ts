// A disposable Blank for the short. The two browser sessions make the ticks and approve the changes.
import { blank } from "catboat/blank";
import { folder } from "catboat/files";

import { aisles } from "../../../examples/assemblies/aisles.ts";
import { callTool } from "../../../examples/assemblies/as-code.ts";
import { written } from "../../../examples/assemblies/lists.ts";

const root = crypto.randomUUID();
const sam = crypto.randomUUID();
const { server, writer, db } = blank(":memory:", {
  port: 0,
  store: folder(process.argv[2]!),
  root,
  writer: crypto.randomUUID(),
});
const origin = "http://127.0.0.1:" + server.port;
db.run("update member set name = 'Alex' where id = 1");
db.run("insert into member (id, name, inviter) values (2, 'Sam', 1)");
db.run("insert into catboat_link (token, member) values (encrypt(?), 2)", [sam]);

const lists = await written();
lists.code["lists.migration.sql"] += `
insert into list values (1, 'Saturday shop', 1);
insert into share values (1, 2);
insert into item (list, text) values (1,'Pears'), (1,'Milk'), (1,'Croissants'), (1,'Tomatoes'), (1,'Butter');
`;
const proposal = aisles(lists.code["lists.sql"]!, lists.code["an-item.js"]!, false, lists.code["instructions.sql"]);
proposal.says = "Group our shopping by aisle.";
// The stock assembly adds the aisle field. The proposal also sorts the groceries already in our list.
proposal.code["aisles.migration.sql"] += `
insert into aisle (list, name) values (1,'Bakery'), (1,'Dairy'), (1,'Produce');
update item set aisle = (select id from aisle where list = 1 and name = case
  when item.text in ('Croissants', 'Sourdough') then 'Bakery'
  when item.text in ('Milk', 'Butter') then 'Dairy'
  when item.text in ('Pears', 'Tomatoes') then 'Produce' end) where list = 1;
`;

// Only the controlling process sees the two ephemeral sign-in URLs.
console.log(JSON.stringify([root, sam].map((token) => origin + "/in/" + token)));
for await (const line of console) {
  if (line === "stop") break;
  if (line !== "lists" && line !== "aisles") throw Error("Unknown cue");
  const result = await callTool(origin + writer, "add_thing", {
    doc: "assemblies",
    kind: "an-assembly",
    fields: line === "lists" ? lists : proposal,
  });
  if (/error|failed/i.test(result)) throw Error(result);
  console.log("ready");
}
await server.stop(true);
db.close();
