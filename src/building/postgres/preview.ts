// Previews on PostgreSQL: each on a copy of the app's schema. What a Preview is, and what a page may do in one, is
// `src/building/preview.ts`'s. A page's Preview is made by the server that the page is on. But its frame may ask another server for
// a file, or an agent may join it from another, so each is recorded in `catboat_preview`, and a server that hasn't made it
// opens the copy too.
import { randomBytes } from "node:crypto";

import type { SQL } from "bun";

import type { Preview as FindPreview } from "../../features/door/mcp.ts";
import { catboat } from "../../features/people/catboat.ts";
import { copiesByPass, hashPass, keptOf, whoHolds } from "../../features/people/links/postgres/pass.ts";
import { joinCopy } from "../../runtime/feature.ts";
import { type Catboat } from "../../runtime/loop.ts";
import { type Told } from "../../runtime/tell/compare.ts";
import type { Rows } from "../../store/in-write.ts";
import { openPostgresDocStore, type PostgresDocStore } from "../../store/postgres/postgres.ts";
import { quoteName, rowsPg } from "../../store/postgres/sql.ts";
import { reading } from "../../store/postgres/transaction.ts";
import { type Who } from "../../store/store.ts";
import { logged, No } from "../../store/write.ts";
import { createPreviews, isRefusedInPreview, isStillSo, mayJoin, type Preview, recordSeen } from "../preview.ts";
import { dropTrialSchema, makeTrialSchemaName } from "./copy.ts";
import { type App, explainPg } from "./sql.ts";
import { applyToCopy, copyForTrial, runInCopy } from "./trial.ts";

/** Work that nobody waits for until the server stops. A fault in it goes to the log. */
export function createBackgroundWork() {
  const going = new Set<Promise<unknown>>();
  /** Have the server's stop wait for work that someone else waits for too. */
  function follow<T>(work: Promise<T>) {
    const done: Promise<unknown> = work.catch(() => {}).finally(() => going.delete(done));
    going.add(done);
    return work;
  }
  return {
    follow,
    begin: (what: string, work: Promise<unknown>) => void follow(work).catch((e) => logged(`${what} failed:`, e)),
    async end() {
      while (going.size) await Promise.all(going);
    },
  };
}

/** What a server tries and previews assemblies with. */
export type Serving = {
  s: Catboat;
  store: PostgresDocStore;
  app: App;
  sql: SQL;
  trialSql?: SQL;
  timeout: number;
  previewMinutes: number;
  isServerUp: () => boolean;
  background: ReturnType<typeof createBackgroundWork>;
};

type PreviewHere = Preview & { copy: Awaited<ReturnType<typeof openCopy>>; link: string };

/** A Preview as `catboat_preview` has it. `copy` is its schema's name. */
type PreviewRow = {
  id: string;
  who: string;
  link: string;
  assembly: number;
  draft: number;
  version: number;
  copy: string;
  until: number;
};

type CopyRow = Pick<PreviewRow, "id" | "copy" | "until">;

/** Copy the app's schema, make an assembly live there, and open the app on it. */
async function openCopy(
  { s, sql, trialSql, timeout, app: { remake, secret, compute } }: Serving,
  fromSchema: string,
  assembly: Who,
  tell: (change: Told) => void,
) {
  const schema = makeTrialSchemaName("pv");
  try {
    const trial = await copyForTrial(sql, fromSchema, schema, assembly, { secret, trialSql });
    await runInCopy(trial, schema, timeout, async (tx) => {
      await remake(tx, schema);
      await applyToCopy(tx, schema, { remake, secret, compute }, assembly);
    });
    // it listens for changes, as an agent may join on another server, and write there
    const store = await openPostgresDocStore(trial, { schema, secret, timeoutMs: timeout });
    const app = catboat(store, secret, undefined, tell);
    await joinCopy(s, app);
    return {
      schema,
      app,
      close: async () => {
        await app.drain();
        await Promise.allSettled([dropTrialSchema(trial, schema)]);
      },
    };
  } catch (e) {
    const why = await explainPg(trialSql ?? sql, schema, e);
    await Promise.allSettled([dropTrialSchema(trialSql ?? sql, schema)]);
    throw new No(why, { cause: e });
  }
}

const TAKING_AWAY = "taking away what a page left";

/** The copies that another server made, and this one has opened for a file or an agent. Each is closed once its Preview has
 * ended, when another is next asked for. */
function createJoinedCopies({ s, sql, trialSql, timeout, background, app: { secret } }: Serving) {
  const joined = new Map<string, { app: Promise<Catboat>; until: number }>();

  function leave(id: string) {
    const copy = joined.get(id);
    joined.delete(id);
    if (copy)
      background.begin(
        TAKING_AWAY,
        copy.app.then((app) => app.drain()),
      );
  }

  async function open(schema: string) {
    const store = await openPostgresDocStore(trialSql ?? sql, {
      schema,
      secret,
      listen: false,
      timeoutMs: timeout,
      joins: true,
    });
    const app = catboat(store, secret);
    await joinCopy(s, app);
    return app;
  }

  return {
    join({ id, copy, until }: CopyRow) {
      for (const [other, { until }] of joined) if (until < Date.now()) leave(other);
      const held = joined.get(id);
      if (held) return held.app;
      const app = open(copy);
      joined.set(id, { app, until });
      // one that couldn't be opened is tried again the next time it is asked for
      app.catch(() => joined.delete(id));
      return app;
    },
    leaveAll() {
      for (const id of joined.keys()) leave(id);
    },
  };
}

export function createPostgresPreviews(serving: Serving) {
  const { s, sql, trialSql, store, previewMinutes, isServerUp, background } = serving;
  const readPg = reading(sql, store.schema);
  const rows: Rows = (text, ...given) => readPg((tx) => rowsPg(tx)(text, ...given));
  const joined = createJoinedCopies(serving);

  function drop({ id, copy }: PreviewHere) {
    // its row first, so that whoever is using the copy as it goes finds that the Preview has ended
    const forgotten = store.mutate(async (tx) => void (await tx`delete from catboat_preview where id = ${id}`), {
      lock: false,
    });
    background.begin(TAKING_AWAY, forgotten.finally(copy.close));
  }

  /** Record a Preview where every server finds it, and take away those whose time is up. */
  const record = ({ id, pass, link, assembly, draft, version, copy, expiresAt }: PreviewHere, me: Who) =>
    store.mutate(
      async (tx) => {
        await tx`delete from catboat_preview where until < ${Date.now()}`;
        await tx`
          insert into catboat_preview (id, pass, who, link, assembly, draft, version, copy, until)
          values (${id}, ${hashPass(pass)}, ${String(me)}, ${link}, ${Number(assembly)}, ${draft}, ${version},
            ${copy.schema}, ${expiresAt})`;
      },
      { lock: false },
    );

  const { open, close, endAll, handle } = createPreviews<PreviewHere>({
    rows,
    async make({ id, ws, me, tell, assembly, draft, version }) {
      const copy = await openCopy(serving, store.schema, assembly, tell);
      const preview: PreviewHere = {
        id,
        assembly,
        draft,
        version,
        copy,
        app: copy.app,
        pass: randomBytes(16).toString("hex"),
        link: keptOf(store, ws.data),
        expiresAt: Date.now() + previewMinutes * 60_000,
      };
      try {
        await record(preview, me);
      } catch (e) {
        drop(preview);
        throw e;
      }
      return preview;
    },
    async hasTimeLeft(preview, ws) {
      if (preview.expiresAt <= Date.now()) return false;
      // the page's link was replaced: the Preview is good while the new one is
      const link = keptOf(store, ws.data);
      if (preview.link !== link) {
        const { id } = preview;
        preview.link = link;
        await store.mutate(async (tx) => void (await tx`update catboat_preview set link = ${link} where id = ${id}`), {
          lock: false,
        });
      }
      return true;
    },
    drop,
    recordSeen: (preview, me) => store.mutate(async (tx) => void (await recordSeen(rowsPg(tx), preview, me))),
    isServerUp,
  });

  /** The row of an open Preview, on whichever server its page is, by its id or its pass's hash: while the page's link still lets in
   * the same person, and the assembly and the app are still as the Preview shows them. */
  async function findRow(by: "id" | "pass", value: string) {
    const [row] = await readPg(
      async (tx) =>
        (await tx.unsafe(
          `select id, who, link, assembly, draft, version, copy, until::float8 as until from catboat_preview
           where ${by} = $1 and until > $2`,
          [value, Date.now()],
        )) as PreviewRow[],
    );
    if (!row || !(await isStillSo(rows, row))) return undefined;
    const who = await whoHolds(store, s, row, false);
    return who == null ? undefined : { ...row, who };
  }

  const appOf = (row: CopyRow) => [...open.values()].find(({ id }) => id === row.id)?.app ?? joined.join(row);

  /** That row, and the Preview's copy of the app. */
  async function findCopy(by: "id" | "pass", value: string) {
    const row = await findRow(by, value);
    if (!row) return undefined;
    try {
      return { who: row.who, copy: await appOf(row) };
    } catch (e) {
      if (await findRow(by, value)) throw e;
      return undefined; // it ended as its copy was opened here
    }
  }

  copiesByPass.set(s, (pass) => findCopy("pass", hashPass(pass)));

  /** The Preview an agent asks to join by its id, if it is one of their own member's. */
  const find: FindPreview = async (agent, id) => {
    const row = await findRow("id", id);
    if (!row || !(await mayJoin(rows, agent, row.who))) return undefined;
    const found = await findCopy("id", id);
    return found && { t: found.copy, refuses: isRefusedInPreview };
  };

  return {
    close,
    endAll,
    find,
    handle: (...asked: Parameters<typeof handle>) => background.follow(handle(...asked)),
    /** What reads the files live in the Preview that a pass opens. */
    files: async (pass: string) => {
      const row = await findRow("pass", hashPass(pass));
      if (!row) return undefined;
      const copy = quoteName(row.copy);
      return async (name: string) => {
        const [file] = (await (trialSql ?? sql).unsafe(
          `select c.code from ${copy}.catboat_assembly_live l
           join ${copy}.catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
           where l.name = $1`,
          [name],
        )) as { code: string }[];
        return file?.code;
      };
    },
    stop() {
      endAll();
      joined.leaveAll();
    },
  };
}
