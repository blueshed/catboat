// A snapshot store's bucket, on Google Cloud Storage.
import type { ObjectMeta, ObjectStore } from "../objects.ts";
import { bucketOf, type GcsOptions } from "./google.ts";

type GcsObject = { generation: string; metadata?: { opId?: string } };
const metaOf = async (res: Response): Promise<ObjectMeta> => {
  const { generation, metadata } = (await res.json()) as GcsObject;
  return { generation, opId: metadata?.opId };
};

/** A bucket of Google Cloud Storage, for `openSnapshotStore` or `snapshotApp`. */
export function gcsObjectStore(opts: GcsOptions): ObjectStore {
  const { nameOf, objectUrl, uploadUrl, ask, find } = bucketOf(opts);
  const head = async (key: string) => {
    const res = await find("GCS head", objectUrl(key));
    return res && metaOf(res);
  };
  return {
    head,
    async get(key) {
      const meta = await head(key);
      if (!meta) return null;
      // asked for by its generation: where that has gone, another took its place, and the store isn't empty
      const res = await ask("GCS get", `${objectUrl(key)}?alt=media&generation=${encodeURIComponent(meta.generation)}`);
      return { ...meta, bytes: await res.bytes() };
    },
    async put(key, bytes, { ifGenerationMatch, contentType = "application/octet-stream", opId }) {
      const boundary = `catboat-${crypto.randomUUID()}`;
      const about = JSON.stringify({ name: nameOf(key), contentType, metadata: { opId } });
      const body = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${about}\r\n` +
            `--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`,
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--`),
      ]);
      const url = `${uploadUrl}?uploadType=multipart&ifGenerationMatch=${encodeURIComponent(ifGenerationMatch)}`;
      const headers = { "Content-Type": `multipart/related; boundary=${boundary}` };
      return metaOf(await ask("GCS put", url, { method: "POST", headers, body }));
    },
    async delete(key, ifGenerationMatch) {
      const url = `${objectUrl(key)}?ifGenerationMatch=${encodeURIComponent(ifGenerationMatch)}`;
      await find("GCS delete", url, { method: "DELETE" });
    },
  };
}
