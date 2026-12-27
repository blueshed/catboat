// The query and its JSON (docs/spec.md, runtime 2 and 3): one doc, as one person may see it, asked of its view whole.
import { of, type Step } from "../../store/step.ts";
import { type DocViewPart, viewOf, type Who } from "../../store/store.ts";
import type { OnStore } from "../on-store.ts";
import { docKey, readWhole, type Seen, type Whole } from "../tell/open-doc.ts";

export function queryOn({ store }: OnStore) {
  /** How many parts each view had, as last asked. */
  const counts = new Map<string, number>();

  /** The parts of a doc's view, each a piece of its `union all`: none, if there is no such view. */
  function* partsOf(view: string, tx?: unknown): Step<DocViewPart[]> {
    const parts = yield* of(store.partsOf(view, tx));
    counts.set(view, parts.length);
    return parts;
  }

  /** One person's one doc, whole. A text that `seen` has is read already. */
  function* whole(who: Who, doc: string, seen: Seen = new Map()): Step<Whole> {
    const view = viewOf(doc);
    const parts = yield* partsOf(view);
    const texts = parts.length ? yield* of(store.ask(view, [...parts.keys()], [{ who, doc }])) : undefined;
    return readWhole(doc, parts.length, !!parts[0]?.sort, texts?.get(docKey(who, doc)), seen);
  }

  return { partsOf, whole, countOf: (view: string) => counts.get(view) };
}
