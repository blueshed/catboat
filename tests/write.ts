// Writing to a store as catboat does, for a test of the store itself.
import { type DocStore, hooksOf, type Who } from "../src/store/store.ts";
import { type Write } from "../src/store/write.ts";

/** Answered the tables written, none if nothing changed, or the words it was refused in. */
export async function write(store: DocStore, msg: Write, me: Who = 1) {
  const out = await hooksOf(store)!.write(me, msg, () => {});
  return "no" in out ? out.no : (out.wrote?.tables ?? []);
}
