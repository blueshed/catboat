// Lists changed by an assembly written over it (`aisles/`), for the tests that need one on another: its own tables, a view of
// Lists' and a web component of Lists' written again whole, and words of its own. An example of an app that grows is
// `examples/assemblies/due/`.
import { read } from "../../examples/assemblies/carry.ts";
import { live, propose } from "../../examples/assemblies/door.ts";
import { mergeInstructions } from "../../examples/assemblies/instructions.ts";
import { without } from "../../src/sql.ts";

const at = `${import.meta.dir}/aisles`;

/** Write it through a door to an app that has Lists. Answers what the door said. */
export async function write(door: string) {
  const now = await live(door);
  return propose(door, {
    says: "A list has aisles, and an aisle holds its items: an item is put in one by its name.",
    code: {
      ...(await read(at)),
      // `aisles.sql` says a list's doc; the rest of Lists' SQL stays as it is live
      "lists.sql": without(now["lists.sql"]!, new Set(["doc_list"])),
      "instructions.sql": mergeInstructions(
        now["instructions.sql"]!,
        "aisles",
        (await Bun.file(`${at}/aisles.md`).text()).trim(),
      ),
    },
  });
}
