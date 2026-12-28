// Previews on SQLite: each on a copy of the store in memory, which only this server has. What a Preview is, and what a page
// may do in one, is `preview.ts`'s.
import type { Database } from "bun:sqlite";

import { attachCompute } from "../features/compute/compute.ts";
import { placeExamples } from "../features/compute/needs/preview-needs.ts";
import type { Preview as FindPreview } from "../features/door/mcp.ts";
import { attachUndo, undoOptionsOf } from "../features/history/undo/undo.ts";
import { catboat } from "../features/people/catboat.ts";
import { pass, whosePass } from "../features/people/links/pass.ts";
import { type Catboat } from "../runtime/loop.ts";
import { type Rows } from "../store/in-write.ts";
import { has } from "../store/sqlite/migrations.ts";
import { rowsIn } from "../store/sqlite/write/in-write.ts";
import { logged } from "../store/write.ts";
import {
  createPreviews,
  isRefusedInPreview,
  isStillSo,
  mayJoin,
  type Preview,
  PREVIEW_MINUTES,
  recordSeen,
} from "./preview.ts";
import { hasCompute } from "./sql.ts";
import { applyToCopy, copyStore, type Remake, writeAsCatboat } from "./trial/copy.ts";

export function createSqlitePreviews(s: Catboat, remake: Remake) {
  const rows: Rows = (sql, ...given) => rowsIn(s.db)(sql, ...given);

  const { open, ...previews } = createPreviews<Preview & { db: Database }>({
    rows,
    async make({ id, ws, me, tell, isHeld, ...shown }) {
      const db = copyStore(s.db, remake);
      try {
        applyToCopy(remake, db, shown.assembly);
        const isTheirs = async () => (await s.whoIs(ws)) === me;
        const app = catboat(db, undefined, undefined, async (change) => {
          if (await isTheirs()) tell(change);
        });
        // formulas are worked out as in the app, but no source is run: the examples that the needs give stand in for what
        // sources bring. Compute comes before undo, as in the app, so that undo keeps what a formula became
        if (hasCompute(db)) attachCompute(app, placeExamples);
        if (has(db, "catboat_undo")) attachUndo(app, undoOptionsOf(s));
        const isGood = async () => isHeld() && (await isTheirs()) && (await isStillSo(rows, shown));
        const made = pass(s, me, isGood, PREVIEW_MINUTES, app, "try");
        return { ...shown, id, db, app, pass: made.pass, expiresAt: made.until };
      } catch (e) {
        db.close();
        throw e;
      }
    },
    hasTimeLeft: async ({ expiresAt }) => expiresAt > Date.now(),
    drop: ({ db }) => db.close(),
    async recordSeen(preview, me) {
      writeAsCatboat(s, (on) => recordSeen(rowsIn(on), preview, me)).catch((e) =>
        logged("recording preview seen failed:", e),
      );
    },
    isServerUp: () => !s.unavailable(),
  });

  /** The Preview an agent asks to join by its id, while its pass is still good, if it is one of their own member's. The agent
   * is never given the pass. */
  const find: FindPreview = async (agent, id) => {
    const preview = [...open.values()].find((one) => one.id === id);
    const holder = preview && (await whosePass(s, preview.pass, "try"));
    if (holder && (await mayJoin(rows, agent, holder.who))) return { t: preview.app, refuses: isRefusedInPreview };
  };

  /** What reads the files live in the Preview that a pass opens. */
  const files = async (previewPass: string) => {
    const db = (await whosePass(s, previewPass, "try"))?.copy?.db;
    return (
      db &&
      (async (name: string) =>
        db
          .query<{ code: string }, [string]>(
            `select c.code from catboat_assembly_live l join catboat_assembly_code c
             on c.assembly = l.assembly and c.name = l.name where l.name = ?`,
          )
          .get(name)?.code)
    );
  };

  return { ...previews, find, files };
}
