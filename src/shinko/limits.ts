// Copied from blueshed/shinko src/limits.ts at 915f4fd (v0.13.0 and after), its imports given .ts for catboat's bundler; keep in step by hand
/**
 * Limits: what a peer, and a connection to one, will not take.
 *
 * A limit is a number, or Infinity for none. It is a leaf, importing nothing,
 * so that the end of a wire that only connects (wire.ts) needn't carry the
 * rest of shinko with it.
 */

/** How many bytes value, which is JSON, is as JSON text. */
export const sizeOf = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).byteLength;

/** Throws if value, which is JSON, is more than `max` bytes as JSON text: what a limit on a value counts. */
export function checkSize(value: unknown, max: number) {
  const size = sizeOf(value);
  if (size > max) throw new Error(`that value is ${size} bytes; a value may be at most ${max}`);
}

/**
 * The limits `given` names, over `defaults`: each a number of at least 0, or
 * Infinity for none. Throws on one that isn't a number like that, or isn't a
 * limit there is (a typo would otherwise leave a limit at its default, unsaid).
 */
export function limits<T extends Record<string, number>>(given: object | undefined, defaults: T): T {
  const held: Record<string, number> = { ...defaults };
  for (const [name, limit] of Object.entries(given ?? {})) {
    if (!Object.hasOwn(defaults, name)) throw new Error(`${JSON.stringify(name)} is not a limit`);
    if (limit === undefined) continue; // left out, as if it weren't there
    if (typeof limit !== "number" || !(limit >= 0))
      throw new Error(`${name} is a limit: a number, 0 or more (Infinity for none)`);
    held[name] = limit;
  }
  return held as T;
}
