// The images in a doc, which `read_doc` answers beside the doc's things so that an agent can see them.
import { readBounded } from "../../../runtime/bounded-body.ts";
import { every } from "../../../runtime/page/attrs.ts";
import type { Thing } from "../../../runtime/read/json.ts";
import { openKept } from "../../../store/kept-file.ts";
import type { Store } from "../../../store/store.ts";

/** The most an agent is shown at once, as it reads every image it is sent. */
const MAX_IMAGES = 8;
const MAX_IMAGE_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024;
const IMAGE_NAME = /^file:([0-9a-f]{64}\.(?:png|jpe?g|gif|webp|avif))$/;

/** The images that a doc's things refer to, as MCP has an image. One that is too big, or can't be read, is left out. */
export async function imagesIn(things: Thing[], store: Store) {
  const values = every(things).flatMap(([thing]) => Object.values<unknown>({ ...thing.fields }));
  const keys = values.flatMap((value) => (typeof value === "string" && IMAGE_NAME.exec(value)?.[1]) || []);
  const images: { type: "image"; data: string; mimeType: string }[] = [];
  let bytesLeft = MAX_TOTAL_BYTES;
  for (const key of [...new Set(keys)].slice(0, MAX_IMAGES)) {
    const bytes = await openKept(store, key)
      .then(
        (file) =>
          file && readBounded(file.stream() as ReadableStream<Uint8Array>, Math.min(MAX_IMAGE_BYTES, bytesLeft)),
      )
      .catch(() => null);
    if (!bytes) continue;
    bytesLeft -= bytes.byteLength;
    images.push({ type: "image", data: bytes.toString("base64"), mimeType: Bun.file(key).type });
  }
  return images;
}
