// The files an app keeps (`catboat/files`), on Google Cloud Storage.
import type { Store } from "../../../features/files/files.ts";
import { bucketOf, type GcsOptions } from "./google.ts";

/** A bucket of Google Cloud Storage, to keep files in (`files({ store })`). */
export function gcsFileStore(opts: GcsOptions): Store {
  const { nameOf, objectUrl, uploadUrl, ask, find } = bucketOf(opts);
  return {
    file: (name) => ({
      exists: async () => (await find("GCS file exists", objectUrl(name))) !== null,
      async write(data: Uint8Array<ArrayBuffer>, options?: { type?: string }) {
        const url = `${uploadUrl}?uploadType=media&name=${encodeURIComponent(nameOf(name))}`;
        const headers = { "Content-Type": options?.type || "application/octet-stream" };
        await ask("GCS file write", url, { method: "POST", headers, body: data });
        return data.byteLength;
      },
      stream() {
        // no timeout: a large file is read for as long as whoever asked for it reads
        const stop = new AbortController();
        let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
        return new ReadableStream<Uint8Array>({
          async pull(controller) {
            reader ??= (
              await ask("GCS file get", `${objectUrl(name)}?alt=media`, { signal: stop.signal })
            ).body!.getReader();
            const { done, value } = await reader.read();
            if (done) controller.close();
            else controller.enqueue(value);
          },
          cancel: () => stop.abort(),
        });
      },
      async delete() {
        await find("GCS file delete", objectUrl(name), { method: "DELETE" });
      },
    }),
  };
}
