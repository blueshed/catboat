// Reads a doc from its view, as one person sees it. (`docs/spec.md`, runtime 2 and 3.)
import { docKey, type DocViewPart, viewOf, type Who } from "../../store/store.ts";
import type { OnStore } from "../store-kind.ts";
import { createReadings, type Readings, textsIn, type Whole } from "./parts.ts";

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

  /** Read a doc whole. A text that is among `readings` isn't parsed again. */
  async function readDoc(who: Who, doc: string, readings: Readings = createReadings()): Promise<Whole> {
    const view = viewOf(doc);
    let parts = await partsOf(view);
    for (;;) {
      const asked = parts.length ? store.ask(view, [...parts.keys()], [{ who, doc }]) : Promise.resolve(undefined);
      const [answer] = await Promise.allSettled([asked]);
      // an approval may have made the view again meanwhile, and those were then the parts of another
      const now = await partsOf(view);
      const isSame = Bun.deepEquals(parts, now);
      parts = now;
      if (!isSame) continue;
      if (answer.status === "rejected") throw answer.reason;
      return readings.read(doc, textsIn(answer.value?.get(docKey(who, doc)), parts.length));
    }
  }

  return { partsOf, readDoc, rememberCount, knownCount: (view: string) => counts.get(view) };
}
