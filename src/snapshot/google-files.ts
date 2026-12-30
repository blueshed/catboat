// Keeps an app's files (`catboat/files`) in Google Cloud Storage.
import type { Store } from "../core/store.ts";
import { createBucket, type GcsOptions } from "./google.ts";

/** For `files({ store })`. */
export function gcsFileStore(opts: GcsOptions): Store {
  const { nameOf, objectUrl, uploadUrl, ask, find } = createBucket(opts);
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
        // with no time limit, as a large file takes as long as whoever reads it does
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
