// A source that keeps a doc's things in a cell (`doc`), and reads them again each time something is committed.
import type { DocSource } from "../cells/source-entry.ts";
import type { SourceContext, SourceRun } from "./source-run.ts";

export function runDoc({ cells, services }: SourceContext, run: SourceRun, source: DocSource) {
  /** What was last written, and what is being written, as JSON text. One refused is written again at the next commit. */
  let written: string | undefined;
  let writing: string | undefined;
  /** How many reads have begun: where one begins before another ends, only the last is used. */
  let reads = 0;
  /** The longest chain of sources behind any of those reads. */
  let depth = 0;

  async function read() {
    const thisRead = ++reads;
    depth = Math.max(depth, cells.takeChainDepth(run.id));
    const doc = await services.readDoc(source.doc).catch((e: Error) => e);
    if (thisRead !== reads) return;
    if (doc instanceof Error) return run.fail(doc);
    // no source could have changed a doc that reads no cell
    const chain = doc.cells ? depth : 0;
    depth = 0;
    const things = JSON.stringify(doc.things);
    if (things === written || things === writing) return;
    writing = things;
    void run
      .set(doc.things, chain)
      .then(() => (written = things), run.fail)
      .finally(() => writing === things && (writing = undefined));
  }

  void read();
  run.onStop.push(cells.onChange(() => void read()));
}
