// A source that keeps a doc's things in a cell (`doc`).
import type { Doc } from "../source-entry.ts";
import type { On, Run } from "./source-run.ts";

/** A doc: its things, again each time a commit changes how they read. */
export function reads({ cells, reach }: On, run: Run, source: Doc) {
  /** What it has written, and is writing: one refused is written again at the next commit. */
  let written: string | undefined;
  let writing: string | undefined;
  // read again while it is still being read, only the last is heard, as deep as the deepest of them
  let looks = 0;
  let deep = 0;
  const look = async () => {
    const mine = ++looks;
    deep = Math.max(deep, cells.depth(run.id));
    const read = await reach.doc(source.doc).catch((e: Error) => e);
    if (mine !== looks) return;
    if (read instanceof Error) return run.fails(read);
    // no set of a source's changes a doc that reads no cell
    const depth = read.cells ? deep : 0;
    deep = 0;
    const now = JSON.stringify(read.things);
    if (now === written || now === writing) return;
    writing = now;
    void run
      .set(read.things, depth)
      .then(() => (written = now), run.fails)
      .finally(() => writing === now && (writing = undefined));
  };
  void look();
  run.stops.push(cells.heard(() => void look()));
}
