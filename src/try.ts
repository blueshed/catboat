// Trial subprocess (`catboat/assemblies`, todo 242): tries an assembly's SQL on a sanitized copy of the store in a
// separate OS process so a query that never ends can be killed immediately (SIGKILL) without leaving native SQLite
// running or stopping the server or later starts.
import { Database } from "bun:sqlite";

import { twice as said } from "./attrs.ts";
import { No, viewOf, type Who } from "./catboat.ts";
import { has, record } from "./forward.ts";
import { checkNames, docs, dropViews, enforceEncrypted } from "./members.ts";
import { plain, seals } from "./seal.ts";
import { begins } from "./sql.ts";
import { health } from "./touched.ts";

export type Task = {
  bytes: Uint8Array;
  assembly: Who;
  parts: string[];
  mark: string;
  seal?: string;
};
export type Outcome = { words: string; fails?: 1 };

const BARRED = ["attach", "vacuum", "begin", "commit", "end", "rollback", "savepoint", "release", "pragma"];

const written = (on: Database, words: string) => {
  const quoted = `'${words.replaceAll("'", "''")}'`;
  return (
    on
      .query(
        `select 1 from sqlite_master where instr(sql, ?1) union all select 1 from catboat_assembly_code where instr(code, ?1)`,
      )
      .get(quoted) != null
  );
};

function own(code: string) {
  const word = begins(code).find((w) => BARRED.includes(w));
  if (word)
    throw new Error(`an assembly doesn't say \`${word}\`: its SQL is run on this store alone, all of it or none`);
  return code;
}

function fit(on: Database, e: unknown) {
  const { code, message } = e as { code?: string; message: string };
  if (code === "SQLITE_CONSTRAINT_TRIGGER")
    return written(on, message) ? message : "a rule refused it, in words its SQL doesn't say";
  return message.replace(/'((?:[^']|'')*)'/g, (all, words: string) =>
    written(on, words.replaceAll("''", "'")) ? all : "'…'",
  );
}

const live = (on: Database) =>
  has(on, "catboat_assembly_live")
    ? on
        .query<{ code: string }, []>(
          `select c.code from catboat_assembly_live l join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
           where l.name glob '*.sql' order by l.name`,
        )
        .all()
        .map((c) => c.code)
        .join("\n;\n")
    : "";

const rows = (on: Database) =>
  new Map(
    on
      .query<{ name: string }, []>(
        `select name from sqlite_master where type = 'table' and name not glob 'sqlite_*' and name not glob 'catboat_*'
         order by name`,
      )
      .all()
      .map(({ name }) => [name, on.query<{ n: number }, []>(`select count(*) n from "${name}"`).get()!.n]),
  );

function remake(on: Database, parts: string[], mark: string, seal?: string) {
  try {
    const sql = own(live(on));
    const ready = seal ? sql : plain(sql);
    on.transaction(() => {
      dropViews(on);
      for (const part of parts) {
        const text = part.replaceAll(mark, () => ready);
        if (text.trim()) on.run(text);
      }
      docs(on);
      checkNames(on);
      enforceEncrypted(on);
    })();
  } catch (e) {
    throw new No(`its SQL: ${fit(on, e)}`);
  }
}

function steps(on: Database, assembly: Who) {
  for (const { name, code } of on
    .query<{ name: string; code: string }, [Who]>(
      `select name, code from catboat_assembly_code where assembly = ? and name glob '*.step.sql' and code <> '' order by name`,
    )
    .all(assembly)) {
    try {
      const text = own(code);
      on.run(seals(on).sealed ? text : plain(text));
    } catch (e) {
      throw new No(`${name}: ${fit(on, e)}`);
    }
    record(on, `assembly ${assembly}: ${name}`);
  }
}

function twice(on: Database) {
  const all = on
    .query<{ doc: string; things: string }, []>(
      `select doc, json_group_array(json_object('kind', kind, 'key', key, 'fields', json(fields))) things
       from docs group by who, doc`,
    )
    .all();
  for (const { doc, things } of all) {
    const t = said(JSON.parse(things));
    if (!t) continue;
    const view = viewOf(doc);
    const there = on.query(`select 1 from sqlite_master where type = 'view' and name = ?`).get(view);
    return `${written(on, t.kind) ? t.kind : "a thing"} is said twice in ${there ? `a doc of ${view}` : "a doc"}, differently`;
  }
}

function run({ bytes, assembly, parts, mark, seal }: Task): Outcome {
  let on: Database | undefined;
  try {
    on = Database.deserialize(bytes);
    seals(on, seal);
    on.run(`pragma foreign_keys = off`);
    on.run(`pragma legacy_alter_table = off`);
    const before = rows(on);
    on.transaction(() => {
      steps(on!, assembly);
      remake(on!, parts, mark, seal);
      if (on!.query(`pragma foreign_key_check`).get()) throw new No("it leaves a row pointing at one that isn't there");
      for (const doc of ["members", "code"])
        if (!on!.query(`select 1 from docs where who = 1 and doc = ?`).get(doc))
          throw new No(`it takes ${doc} from the page`);
      const shown = on!.query<{ n: number }, []>(`select count(*) n from docs where who = 1 and doc = 'assemblies'`);
      const waiting = on!.query<{ n: number }, []>(`select count(*) n from catboat_assembly where approved is null`);
      if (shown.get()!.n !== waiting.get()!.n) throw new No("it takes assemblies from the page");
    })();
    on.run(`pragma foreign_keys = on`);
    // and a start after it, which runs its SQL again
    remake(on, parts, mark, seal);
    const fault = twice(on);
    if (fault) throw new No(fault);
    const after = rows(on);
    const lost = [...before]
      .filter(([t, n]) => (after.get(t) ?? 0) < n)
      .map(([t, n]) => `${t} ${n} → ${after.get(t) ?? "gone"}`);
    const fresh = [...after].filter(([t]) => !before.has(t)).map(([t]) => t);
    const grew = [...after]
      .filter(([t, n]) => before.has(t) && n > before.get(t)!)
      .map(([t, n]) => `${t} ${before.get(t)} → ${n}`);
    const words = [
      "It runs on a copy of the store, and a start after it.",
      lost.length ? `Rows are lost: ${lost.join(", ")}.` : "No row is lost.",
      fresh.length ? `New tables: ${fresh.join(", ")}.` : "",
      grew.length ? `Rows added: ${grew.join(", ")}.` : "",
      health(on),
    ]
      .filter(Boolean)
      .join(" ");
    return { words };
  } catch (e) {
    const msg = e instanceof No ? e.message : on ? fit(on, e) : (e as Error).message;
    return { words: `It fails on a copy of the store: ${msg}`, fails: 1 };
  } finally {
    on?.close();
  }
}

// Single-shot framed request on stdin: [4-byte BE uint32 headerLen][UTF-8 JSON meta][raw bytes]
const buf = await Bun.stdin.bytes();
const headerLen = new DataView(buf.buffer, buf.byteOffset, 4).getUint32(0);
const meta = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + headerLen))) as Omit<Task, "bytes">;
const bytes = buf.subarray(4 + headerLen);
process.stdout.write(JSON.stringify(run({ ...meta, bytes })));
