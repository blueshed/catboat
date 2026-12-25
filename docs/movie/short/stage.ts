// A disposable Blank for the short. The two browser sessions make the ticks and approve the changes.
import { blank } from "catboat/blank";
import { folder } from "catboat/files";

import { read } from "../../../examples/assemblies/carry.ts";
import { type Assembly, propose } from "../../../examples/assemblies/door.ts";
import { lists } from "../../../examples/assemblies/lists.ts";
import { without } from "../../../tests/blank/packed.ts";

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

const shop = await lists();
shop.code["lists.migration.sql"] += `
insert into list values (1, 'Saturday shop', 1);
insert into share values (1, 2);
insert into item (list, text) values (1,'Pears'), (1,'Milk'), (1,'Croissants'), (1,'Tomatoes'), (1,'Butter');
`;
const cues: Record<string, Assembly> = {
  lists: shop,
  // the film's own (`aisles/`), which says a list's doc with its aisles in place of Lists' view
  aisles: {
    says: "Group our shopping by aisle.",
    code: {
      ...(await read(`${import.meta.dir}/aisles`)),
      "lists.sql": without(shop.code["lists.sql"]!, "doc_list"),
    },
  },
};

// Only the controlling process sees the two ephemeral sign-in URLs.
console.log(JSON.stringify([root, sam].map((token) => origin + "/in/" + token)));
for await (const line of console) {
  if (line === "stop") break;
  const cue = cues[line];
  if (!cue) throw Error("Unknown cue");
  await propose(origin + writer, cue);
  console.log("ready");
}
await server.stop(true);
db.close();
