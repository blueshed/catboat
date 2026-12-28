// Reads what somebody sends, or another server answers, up to a limit.

/** Everything in a stream, or `null` if it is more than `max` bytes. */
export async function readBounded(stream: ReadableStream<Uint8Array>, max: number): Promise<Buffer | null> {
  // `for await` would ask for one more chunk than it gives, past the limit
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
