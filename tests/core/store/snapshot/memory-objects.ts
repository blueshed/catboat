// A bucket in memory, for the tests of a store kept in one: what each put and head does can be the test's to say.
import { ConflictError, type ObjectMeta, type ObjectStore } from "catboat/snapshot";

type Entry = { generation: string; bytes: Uint8Array; opId?: string };

export function memoryObjects() {
  const map = new Map<string, Entry>();
  let gen = 0;
  let beforePut:
    | ((key: string, bytes: Uint8Array, opts: { ifGenerationMatch: string; opId?: string }) => Promise<void> | void)
    | undefined;
  let afterPutHook: ((key: string, meta: ObjectMeta) => Promise<void> | void) | undefined;
  let headOverride: ((key: string) => Promise<ObjectMeta | null> | ObjectMeta | null) | undefined;

  const store: ObjectStore = {
    async head(key) {
      if (headOverride) return headOverride(key);
      const e = map.get(key);
      return e ? { generation: e.generation, ...(e.opId ? { opId: e.opId } : {}) } : null;
    },
    async get(key) {
      const e = map.get(key);
      return e
        ? { generation: e.generation, bytes: new Uint8Array(e.bytes), ...(e.opId ? { opId: e.opId } : {}) }
        : null;
    },
    async put(key, bytes, opts) {
      await beforePut?.(key, bytes, opts);
      const cur = map.get(key);
      const currentGen = cur?.generation ?? "0";
      if (opts.ifGenerationMatch !== currentGen)
        throw new ConflictError(`want ${opts.ifGenerationMatch}, got ${currentGen}`);
      const nextGen = String(++gen);
      const entry: Entry = {
        generation: nextGen,
        bytes: new Uint8Array(bytes),
        ...(opts.opId ? { opId: opts.opId } : {}),
      };
      map.set(key, entry);
      const meta: ObjectMeta = { generation: nextGen, ...(opts.opId ? { opId: opts.opId } : {}) };
      await afterPutHook?.(key, meta);
      return meta;
    },
    async delete(key, ifGenerationMatch) {
      const cur = map.get(key);
      if (!cur) return;
      if (cur.generation !== ifGenerationMatch) throw new ConflictError();
      map.delete(key);
    },
  };

  return {
    store,
    map,
    setBeforePut(fn: typeof beforePut) {
      beforePut = fn;
    },
    setAfterPut(fn: typeof afterPutHook) {
      afterPutHook = fn;
    },
    setHead(fn: typeof headOverride) {
      headOverride = fn;
    },
  };
}
