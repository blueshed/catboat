// Tries each assembly once it is written, on a copy of the store and in another process (`trial.ts`), and writes what came of
// it in its row (`tested`, `fails`).
import { type Catboat } from "../../runtime/loop.ts";
import { type Who } from "../../store/store.ts";
import { logged } from "../../store/write.ts";
import { copyStore, type Remake, writeAsCatboat } from "./copy.ts";
import { runTrial } from "./trial.ts";

/** Answers a function that tries what waits to be tried, one assembly at a time, until the app stops. It returns at once: the
 * trials begin when whoever called it is done, and while they go on, calling it again does nothing. */
export function createTrials(s: Catboat, remake: Remake, timeout: number) {
  const next = () =>
    s.db
      .query<{ id: number; draft: number; version: number }, []>(
        `select id, draft, (select coalesce(max(version), 0) from catboat_assembly) version
         from catboat_assembly where tested is null and approved is null order by id limit 1`,
      )
      .get();

  function tryOne(assembly: Who) {
    const copy = copyStore(s.db, remake);
    try {
      return runTrial({ bytes: copy.serialize(), assembly, parts: remake.parts(copy), seal: remake.seal }, timeout);
    } finally {
      copy.close();
    }
  }

  let isBusy = false;
  let isStopped = false;
  const isDown = () => isStopped || s.unavailable();
  s.onStop(() => void (isStopped = true));
  async function tryAll() {
    try {
      for (let waiting; !isDown() && (waiting = next());) {
        const { id, draft, version } = waiting;
        const { words, fails } = await tryOne(id);
        if (isDown()) return; // it is tried again at the next start
        // written again meanwhile, or the app moved on: this says nothing of it as it now is
        await writeAsCatboat(s, (on) =>
          on.run(
            `update catboat_assembly set tested = ?, fails = ? where id = ? and draft = ? and approved is null
             and (select coalesce(max(version), 0) from catboat_assembly) = ?`,
            [words, fails, id, draft, version],
          ),
        );
      }
    } catch (e) {
      logged("trying an assembly, or telling what it did, failed:", e);
    } finally {
      isBusy = false;
    }
  }

  return () => {
    if (isBusy || isDown() || !next()) return;
    isBusy = true;
    setTimeout(() => void tryAll());
  };
}
