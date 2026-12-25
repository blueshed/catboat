// Previews on PostgreSQL: what a page is told and may do is `src/assembly-preview.ts`'s, on either database; here each is a
// copy of the app's schema, which a file or an agent may come to by another server than its page's.
import { randomBytes } from "node:crypto";

import type { SQL } from "bun";

import assembliesViewsSql from "./assemblies.pg.sql" with { type: "text" };
import { previewing, previewRefuses, SEEN, type Trying, WAITING } from "./assembly-preview.ts";
import { type Catboat, catboat, No, type Socket, type Told, type Who } from "./catboat.ts";
import type { Preview } from "./mcp.ts";
import membersViewsSql from "./members.pg.sql" with { type: "text" };
import { fitPg } from "./postgres-assembly-sql.ts";
import { type App, copyForTrial, runInTrial, tryLive } from "./postgres-assembly-trial.ts";
import { attachComputePg, computeTablesPg } from "./postgres-compute.ts";
import { attachUndoPg, previewCopies } from "./postgres-extras.ts";
import { whoStill } from "./postgres-pass.ts";
import { qi, rowsPg } from "./postgres-sql.ts";
import { openPostgresDocStore, type PostgresDocStore, reading } from "./postgres-store.ts";
import { dropTrialSchema, makeTrialSchemaName } from "./postgres-trial.ts";
import { soon } from "./step.ts";
import { undoOptionsOf } from "./undo.ts";

/** Work begun that nobody waits for, but a server told to stop: what fails of it is said. */
export function doings() {
  const all = new Set<Promise<unknown>>();
  /** Waited for at the end too, by whoever stops the server. */
  function also<T>(work: Promise<T>) {
    const done: Promise<unknown> = work.catch(() => {}).finally(() => all.delete(done));
    all.add(done);
    return work;
  }
  return {
    also,
    begin: (what: string, work: Promise<unknown>) => void also(work).catch((e) => console.error(`${what} failed:`, e)),
    async end() {
      while (all.size) await Promise.all(all);
    },
  };
}

/** What a server does assemblies with: the app and its store, whether it still goes, and what it has begun. */
export type Serving = {
  timeout: number;
  previewMinutes: number;
  s: Catboat;
  sql: SQL;
  trialSql?: SQL;
  store: PostgresDocStore;
  app: App;
  goes: () => boolean;
  doing: ReturnType<typeof doings>;
};

/** A page's Preview, with its copy, and the page's link. */
type Its = Trying & { preview: Awaited<ReturnType<typeof openAssemblyPreviewPg>>; link: string };
/** A Preview as every server reads it. */
type Kept = {
  id: string;
  who: string;
  link: string;
  assembly: number;
  draft: number;
  version: number;
  copy: string;
  until: number;
};

/** Compute on a Preview's copy: its formulas are worked out as the app's are, and no source is run. */
async function previewCompute(t: Catboat, store: PostgresDocStore, secret: string) {
  const live = await reading(
    store.sql,
    store.schema,
  )(
    async (tx) =>
      (await tx`
        select l.name, c.code from catboat_assembly_live l
        join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name where l.name like '%.needs.json'
      `) as { name: string; code: string }[],
  );
  const copy = await attachComputePg(t, store, secret, live);
  t.onStop(copy.close);
}

async function openAssemblyPreviewPg(
  sql: SQL,
  fromSchema: string,
  assembly: Who,
  { trialSql, timeoutMs, relay, ...app }: App & { trialSql?: SQL; timeoutMs: number; relay: (change: Told) => void },
) {
  const { secret, compute } = app;
  const trialSchema = makeTrialSchemaName("pv");
  try {
    const execSql = await copyForTrial(sql, fromSchema, trialSchema, assembly, { secret, trialSql });
    await runInTrial(execSql, trialSchema, timeoutMs, async (tx) => {
      await tx.unsafe(membersViewsSql);
      await tx.unsafe(assembliesViewsSql);
      if (compute) await computeTablesPg(tx);
      await tryLive(tx, trialSchema, app, assembly, fromSchema);
    });
    // it listens: an agent that joins it may write by another server
    const store = await openPostgresDocStore(execSql, { schema: trialSchema, secret, timeoutMs });
    const t = catboat(store, secret, undefined, relay);
    if (compute) await previewCompute(t, store, secret);
    return {
      schema: trialSchema,
      store,
      t,
      close: async () => {
        await t.drain();
        await Promise.allSettled([dropTrialSchema(execSql, trialSchema)]);
      },
    };
  } catch (e) {
    const words = await fitPg(trialSql ?? sql, trialSchema, e);
    await Promise.allSettled([dropTrialSchema(trialSql ?? sql, trialSchema)]);
    throw new No(words, { cause: e });
  }
}

/** The Previews open, on this server and on any other: each a copy of the store of its own, with the assembly it tries
 * made. */
export function previewingPg({ s, sql, trialSql, store, app, timeout, previewMinutes, goes, doing }: Serving) {
  const { secret, compute } = app;
  const readPg = reading(sql, store.schema);
  /** Copies another server made, joined here for a file or an agent. */
  const joined = new Map<string, { t: Promise<Catboat>; until: number }>();
  const takenAway = "taking away what a page left";

  const latest = () =>
    readPg(async (tx) => {
      const [row] = (await tx`
        select coalesce(max(version), 0)::int as v from catboat_assembly where approved is not null
      `) as { v: number }[];
      return row!.v;
    });
  const rows = <T>(text: string, ...given: unknown[]) => readPg((tx) => rowsPg(tx)<T>(text, ...given));
  const waiting = async (assembly: Who) =>
    (await rows<{ draft: number; tested: string | null; fails: number | null }>(WAITING, Number(assembly)))[0];

  /** Take a Preview away: no server serves it from here on, and its copy goes. */
  function drop({ id, preview }: Its) {
    doing.begin(
      takenAway,
      store.mutate(async (tx) => void (await tx`delete from catboat_preview where id = ${id}`), { lock: false }),
    );
    doing.begin(takenAway, preview.close());
  }

  const { trying, endAll, letGo, trial } = previewing<Its>({
    waiting,
    files: async (assembly) =>
      (
        await rows<{ name: string }>(`select name from catboat_assembly_code where assembly = $1`, Number(assembly))
      ).map((f) => f.name),
    async make({ id, ws, me, assembly, draft, relay }) {
      const version = await latest();
      const preview = await openAssemblyPreviewPg(sql, store.schema, assembly, {
        ...app,
        trialSql,
        timeoutMs: timeout,
        relay,
      });
      const undo = undoOptionsOf(s);
      if (undo) attachUndoPg(preview.t, preview.store, undo);
      const made: Its = {
        id,
        assembly,
        draft,
        version,
        t: preview.t,
        preview,
        pass: randomBytes(16).toString("hex"),
        link: ws.data.link,
        expiresAt: Date.now() + previewMinutes * 60_000,
      };
      const { pass, link, expiresAt } = made;
      try {
        await store.mutate(
          async (tx) => {
            await tx`delete from catboat_preview where until < ${Date.now()}`;
            await tx`
              insert into catboat_preview (id, pass, who, link, assembly, draft, version, copy, until)
              values (${id}, ${pass}, ${String(me)}, ${link}, ${Number(assembly)}, ${draft}, ${version},
                ${preview.schema}, ${expiresAt})`;
          },
          { lock: false },
        );
      } catch (e) {
        drop(made);
        throw e;
      }
      return made;
    },
    async lasts(at, ws) {
      if (at.expiresAt <= Date.now()) return false;
      // its page's link was replaced since: it stands by the new one
      if (at.link !== ws.data.link) {
        at.link = ws.data.link;
        await store.mutate(
          async (tx) => void (await tx`update catboat_preview set link = ${at.link} where id = ${at.id}`),
          { lock: false },
        );
      }
      return true;
    },
    drop,
    seen: ({ assembly, draft, version }, me) =>
      store.mutate((tx) => rowsPg(tx)(SEEN, Number(assembly), Number(me), draft, version)),
    goes,
  });

  /** An open Preview, by its ID or its pass, on whichever server its page is, while its page's link opens the app as it
   * did. */
  const previewBy = async (by: "id" | "pass", value: string) => {
    const [kept] = await readPg(
      async (tx) =>
        (await tx.unsafe(
          `select id, who, link, assembly, draft, version, copy, until::float8 as until from catboat_preview
           where ${by} = $1 and until > $2`,
          [value, Date.now()],
        )) as Kept[],
    );
    const who = kept && (await whoStill(store, s, kept, false));
    return who == null ? undefined : { ...kept!, who };
  };

  const leave = (id: string) => {
    const at = joined.get(id);
    joined.delete(id);
    if (at)
      doing.begin(
        takenAway,
        at.t.then((t) => t.drain()),
      );
  };
  /** The app on a Preview's copy: this server's, or one joined, and left by the next joined once the Preview has ended. */
  const appOn = async ({ id, copy, until }: Pick<Kept, "id" | "copy" | "until">) => {
    for (const active of trying.values()) if (active.id === id) return active.t;
    for (const [was, at] of joined) if (at.until < Date.now()) leave(was);
    const had = joined.get(id);
    if (had) return had.t;
    const t = openPostgresDocStore(trialSql ?? sql, {
      schema: copy,
      secret,
      listen: false,
      timeoutMs: timeout,
      joins: true,
    }).then(async (on) => {
      const t = catboat(on, secret);
      if (compute) await previewCompute(t, on, secret);
      const undo = undoOptionsOf(s);
      if (undo) attachUndoPg(t, on, undo);
      return t;
    });
    joined.set(id, { t, until });
    // one that couldn't be opened is asked for again the next time
    t.catch(() => joined.delete(id));
    return t;
  };

  previewCopies.set(s, async (pass) => {
    const kept = await previewBy("pass", pass);
    return kept && { who: kept.who, t: await appOn(kept) };
  });

  /** The copy an agent joins by its trial's id: only one let in for the person who holds that Preview. */
  const lookup: Preview = async (agent, id) => {
    const kept = await previewBy("id", id);
    if (!kept) return;
    // asked of the store, never of the copy
    const [owner] = await readPg(
      async (tx) =>
        (await tx`select member from asks where who = ${String(agent)} and agent <> 0`) as { member: number }[],
    );
    if (
      String(owner?.member) !== String(kept.who) ||
      (await waiting(kept.assembly))?.draft !== kept.draft ||
      (await latest()) !== kept.version
    )
      return;
    return { t: await appOn(kept), refuses: previewRefuses };
  };

  return {
    endAll,
    letGo,
    lookup,
    trial: (ws: Socket, m: Record<string, unknown>, me: Who) => doing.also(soon(trial(ws, m, me))),
    /** A file live in the Preview a pass opens. */
    tried: async (pass: string) => {
      const kept = await previewBy("pass", pass);
      if (!kept) return undefined;
      const at = qi(kept.copy);
      return async (name: string) => {
        const [file] = (await (trialSql ?? sql).unsafe(
          `select c.code from ${at}.catboat_assembly_live l
           join ${at}.catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
           where l.name = $1`,
          [name],
        )) as { code: string }[];
        return file?.code;
      };
    },
    stop() {
      endAll();
      for (const id of joined.keys()) leave(id);
    },
  };
}
