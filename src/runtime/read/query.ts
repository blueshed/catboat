// Reads a doc from its view, as one person sees it. (`docs/spec.md`, runtime 2 and 3.)
import { docKey, type DocViewPart, viewOf, type Who } from "../../store/store.ts";
import type { OnStore } from "../store-kind.ts";
import { readWhole, type TextsRead, type Whole } from "./parts.ts";

export type Reader = ReturnType<typeof createReader>;

export function createReader({ store }: OnStore) {
  /** How many parts each view had when it was last asked. */
  const counts = new Map<string, number>();
  const rememberCount = (view: string, parts: DocViewPart[]) => void counts.set(view, parts.length);

  /** The parts of a view, one for each select in its `union all`. A view that doesn't exist has none. */
  async function partsOf(view: string): Promise<DocViewPart[]> {
    const parts = await store.partsOf(view);
    rememberCount(view, parts);
    return parts;
  }

  /** Read a doc whole. A text already in `textsRead` isn't parsed again. */
  async function readDoc(who: Who, doc: string, textsRead: TextsRead = new Map()): Promise<Whole> {
    const view = viewOf(doc);
    const parts = await partsOf(view);
    const texts = parts.length ? await store.ask(view, [...parts.keys()], [{ who, doc }]) : undefined;
    return readWhole(doc, parts.length, !!parts[0]?.sort, texts?.get(docKey(who, doc)), textsRead);
  }

  return { partsOf, readDoc, rememberCount, knownCount: (view: string) => counts.get(view) };
}
