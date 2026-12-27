// A body read no further than it may be: what a page or an agent sends, and what another server answers.

/** What a stream gives, read no further than `max` bytes: `null` where there are more. */
export async function readBounded(stream: ReadableStream<Uint8Array>, max: number): Promise<Buffer | null> {
  // a reader of its own: `for await` asks for a chunk more than it gives
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}
