// The images a doc's things hold, read for an agent to see with the doc.
import { readBounded } from "../../runtime/bounded-body.ts";
import { every } from "../../runtime/page/attrs.ts";
import type { Thing } from "../../runtime/read/json.ts";
import { openKept, type Store } from "../files/files.ts";

/** The images `read_doc` shows: how large each may be, and all of them, and how many are looked for. */
const MAX_IMAGE_BYTES = 1024 * 1024;
const MAX_IMAGE_TOTAL_BYTES = 2 * 1024 * 1024;
const MAX_IMAGES = 8;
const IMAGE_FILE = /^file:([0-9a-f]{64}\.(?:png|jpe?g|gif|webp|avif))$/;

/** The images a doc's things hold, for an agent to see with the doc: those that can be read, within bounds. */
export async function imagesIn(things: Thing[], store: Store) {
  const keys = new Set<string>();
  for (const [t] of every(things))
    for (const v of Object.values(t.fields ?? {})) {
      const key = typeof v === "string" && IMAGE_FILE.exec(v)?.[1];
      if (key) keys.add(key);
    }
  const images: { type: "image"; data: string; mimeType: string }[] = [];
  let left = MAX_IMAGE_TOTAL_BYTES;
  for (const key of [...keys].slice(0, MAX_IMAGES)) {
    const bytes = await openKept(store, key)
      .then((file) => file && readBounded(file.stream() as ReadableStream<Uint8Array>, Math.min(MAX_IMAGE_BYTES, left)))
      .catch(() => null);
    if (!bytes) continue;
    left -= bytes.byteLength;
    images.push({ type: "image", data: bytes.toString("base64"), mimeType: Bun.file(key).type });
  }
  return images;
}
