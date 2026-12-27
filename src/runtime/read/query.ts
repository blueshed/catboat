// The query and its JSON (docs/spec.md, runtime 2 and 3): one doc, as one person may see it, asked of its view whole.
import { docKey, type DocViewPart, viewOf, type Who } from "../../store/store.ts";
import type { OnStore } from "../store-kind.ts";
import { readWhole, type Seen, type Whole } from "./parts.ts";

export function queryOn({ store }: OnStore) {
  /** How many parts each view had, as last asked. */
  const counts = new Map<string, number>();

  const count = (view: string, parts: DocViewPart[]) => void counts.set(view, parts.length);

  /** The parts of a doc's view, each a piece of its `union all`: none, if there is no such view. */
  async function partsOf(view: string): Promise<DocViewPart[]> {
    const parts = await store.partsOf(view);
    count(view, parts);
    return parts;
  }

  /** One person's one doc, whole. A text that `seen` has is read already. */
  async function whole(who: Who, doc: string, seen: Seen = new Map()): Promise<Whole> {
    const view = viewOf(doc);
    const parts = await partsOf(view);
    const texts = parts.length ? await store.ask(view, [...parts.keys()], [{ who, doc }]) : undefined;
    return readWhole(doc, parts.length, !!parts[0]?.sort, texts?.get(docKey(who, doc)), seen);
  }

  return { partsOf, whole, count, countOf: (view: string) => counts.get(view) };
}
