// How a file is found in the `Store` that an app's files are in, by whatever reads one: the route for files, and an agent's door. A
// sweep takes a file away in steps, and one that stopped partway may have left only its copy (`src/features/files/kept-files.ts`).
import type { Kept, Store } from "./store.ts";

/** Where a sweep puts its copy of a file while it takes the file away. */
export const copyOf = (key: string) => `${key}.sweeping`;

/** A file in the store; or its copy, where a sweep stopped before it put the file back. */
export async function openKept(store: Store, key: string): Promise<Kept | null> {
  for (const file of [store.file(key), store.file(copyOf(key))]) if (await file.exists()) return file;
  return null;
}
