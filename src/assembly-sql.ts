// Shared SQL validation, execution, error redaction, trial runner, and 0.3.16 retained-code migration for assemblies
// (`src/assemblies.ts` and `src/try.ts`, todo 273). One implementation ensures trials and approvals enforce the exact
// same rules.
import { Database } from "bun:sqlite";

import { twice as said } from "./attrs.ts";
import { No, viewOf, type Who } from "./catboat.ts";
import { has, record } from "./forward.ts";
import { checkNames, docs, dropViews, enforceEncrypted } from "./members.ts";
import { plain, seals } from "./seal.ts";
import { begins, past, remade, remadeHead, statementKind, statements } from "./sql.ts";
import { health } from "./touched.ts";

export type Task = {
  bytes: Uint8Array;
  assembly: Who;
  parts: string[];
  mark: string;
  seal?: string;
};
export type Outcome = { words: string; fails: 0 | 1 };

/** How a statement begins that ends the transaction an assembly is run in, or opens another inside it, or reaches past
 * its store: a file beside it (the live store is one), or the server's SQLite, which a pragma may set for every store
 * it holds. A trial is of SQL nobody has approved. The `end` a trigger closes with isn't a statement (`begins`). */
const BARRED = ["attach", "vacuum", "begin", "commit", "end", "rollback", "savepoint", "release", "pragma"];

/** Built-in doc views omitted from trial query-health prose unless an assembly changes them (todo 270). */
const BUILTIN_DOCS = new Set(["doc_assemblies", "doc_code", "doc_members", "doc_trail"]);

/** An assembly's SQL, read before it is run, just as it will be: refused whole where a statement is one of `BARRED`,
 * or a comment is left open, which would take in what is run after it. */
export function own(code: string) {
  const word = begins(code).find((w) => BARRED.includes(w));
  if (word)
    throw new Error(`an assembly doesn't say \`${word}\`: its SQL is run on this store alone, all of it or none`);
  return code;
}

/** Whether words are written in the store's SQL or an assembly's code, quoted as SQL quotes them: a value read
 * from a row isn't, unless its writer knew it already. */
export const written = (on: Database, words: string) => {
  const quoted = `'${words.replaceAll("'", "''")}'`;
  return (
    on
      .query(
        `select 1 from sqlite_master where instr(sql, ?1) union all select 1 from catboat_assembly_code where instr(code, ?1)`,
      )
      .get(quoted) != null
  );
};

/** What SQLite said of a fault, in words a writer may read: a trial runs a draft's SQL over every member's rows,
 * and SQL can put any value it reads in a rule's words (`raise`) or in what SQLite quotes back (a JSON path), so
 * those are said only where its SQL says them (todo 88). */
export function fit(on: Database, e: unknown) {
  const { code, message } = e as { code?: string; message: string };
  if (code === "SQLITE_CONSTRAINT_TRIGGER")
    return written(on, message) ? message : "a rule refused it, in words its SQL doesn't say";
  return message.replace(/'((?:[^']|'')*)'/g, (all, words: string) =>
    written(on, words.replaceAll("''", "'")) ? all : "'…'",
  );
}

/** Every live `*.sql` file (ordered by name), validated per-file with `own()` and `remade()` so an unfinished file
 * cannot consume the next file (review 053, finding 6; todo 265). */
export function liveSql(on: Database) {
  const files = on
    .query<{ name: string; code: string }, []>(
      `select l.name, c.code from catboat_assembly_live l join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
       where l.name glob '*.sql' order by l.name`,
    )
    .all();
  return files
    .map(({ name, code }) => {
      own(code);
      return remade(code, name);
    })
    .join("\n;\n");
}

/** An assembly's migrations (`*.migration.sql`): run once in name order, each recorded in `catboat_forward`. */
export function runSteps(on: Database, assembly: Who) {
  for (const { name, code } of on
    .query<{ name: string; code: string }, [Who]>(
      `select name, code from catboat_assembly_code where assembly = ? and name glob '*.migration.sql' and code <> '' order by name`,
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

/** Post-remake invariants enforced on both trial and approval: foreign keys, `members`, `code`, and all waiting
 * assemblies visible to member 1. */
export function checkGuards(on: Database) {
  if (on.query(`pragma foreign_key_check`).get()) throw new No("it leaves a row pointing at one that isn't there");
  for (const doc of ["members", "code"])
    if (!on.query(`select 1 from docs where who = 1 and doc = ?`).get(doc))
      throw new No(`it takes ${doc} from the page`);
  const shown = on.query<{ n: number }, []>(`select count(*) n from docs where who = 1 and doc = 'assemblies'`);
  const waiting = on.query<{ n: number }, []>(`select count(*) n from catboat_assembly where approved is null`);
  if (shown.get()!.n !== waiting.get()!.n) throw new No("it takes assemblies from the page");
}

/** Words for a thing a doc says twice, differently, as anyone sees it (`twice`); or nothing. When `redact` is true
 * (in a trial), hides any kind or doc name not present in the SQL. */
export function findTwice(on: Database, redact = false) {
  const all = on
    .query<{ doc: string; things: string }, []>(
      `select doc, json_group_array(json_object('kind', kind, 'key', key, 'fields', json(fields))) things
       from docs group by who, doc`,
    )
    .all();
  for (const { doc, things } of all) {
    const t = said(JSON.parse(things));
    if (!t) continue;
    if (!redact) return `${t.kind} ${t.key} is said twice in ${doc}, differently`;
    const view = viewOf(doc);
    const there = on.query(`select 1 from sqlite_master where type = 'view' and name = ?`).get(view);
    return `${written(on, t.kind) ? t.kind : "a thing"} is said twice in ${there ? `a doc of ${view}` : "a doc"}, differently`;
  }
}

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

const docViewSql = (on: Database) =>
  new Map(
    on
      .query<{ name: string; sql: string }, []>(
        `select name, sql from sqlite_master where type = 'view' and name glob 'doc_[a-z]*' order by name`,
      )
      .all()
      .map(({ name, sql }) => [name, sql]),
  );

const instructionKeys = (on: Database) =>
  on.query(`select 1 from sqlite_master where type = 'view' and name = 'doc_instructions'`).get()
    ? on
        .query<{ key: string | number }, []>(
          `select key from doc_instructions where who = 1 and doc = 'instructions' order by key`,
        )
        .all()
        .map((r) => String(r.key))
    : [];

function remakeParts(on: Database, parts: string[], mark: string, seal?: string) {
  try {
    const sql = liveSql(on);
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

/** Run an assembly trial on a serialized sanitized copy of the store, returning a structured `Outcome` (`fails: 0 | 1`). */
export function runTrialInMemory({ bytes, assembly, parts, mark, seal }: Task): Outcome {
  let on: Database | undefined;
  try {
    on = Database.deserialize(bytes);
    seals(on, seal);
    on.run(`pragma foreign_keys = off`);
    on.run(`pragma legacy_alter_table = off`);
    const before = rows(on);
    const beforeViews = docViewSql(on);
    const beforeInstructions = instructionKeys(on);
    on.transaction(() => {
      runSteps(on!, assembly);
      remakeParts(on!, parts, mark, seal);
      checkGuards(on!);
    })();
    on.run(`pragma foreign_keys = on`);
    // and a start after it, which runs its SQL again
    remakeParts(on, parts, mark, seal);
    const fault = findTwice(on, true);
    if (fault) throw new No(fault);
    const after = rows(on);
    const afterViews = docViewSql(on);
    const afterInstructions = new Set(instructionKeys(on));
    const lost = [...before]
      .filter(([t, n]) => (after.get(t) ?? 0) < n)
      .map(([t, n]) => `${t} ${n} → ${after.get(t) ?? "gone"}`);
    const fresh = [...after].filter(([t]) => !before.has(t)).map(([t]) => t);
    const grew = [...after]
      .filter(([t, n]) => before.has(t) && n > before.get(t)!)
      .map(([t, n]) => `${t} ${before.get(t)} → ${n}`);
    // todo 268 (review 046, finding 17): report dropped instructions keys safely without leaking row values
    const droppedInstructions = beforeInstructions.filter((k) => !afterInstructions.has(k));
    const droppedPublic = droppedInstructions.filter((k) => written(on!, k));
    const droppedHidden = droppedInstructions.length - droppedPublic.length;
    const lostInstructions = droppedInstructions.length
      ? `instructions no longer says: ${[...droppedPublic, ...(droppedHidden ? [`${droppedHidden} other`] : [])].join(
          ", ",
        )}.`
      : "";
    // todo 270 (review 046, finding 17): report query health only for app doc views or modified built-in views
    const focusViews = new Set(
      [...afterViews.entries()]
        .filter(([name, sql]) => !BUILTIN_DOCS.has(name) || beforeViews.get(name) !== sql)
        .map(([name]) => name),
    );
    const words = [
      "It runs on a copy of the store, and a start after it.",
      lost.length ? `Rows are lost: ${lost.join(", ")}.` : "No row is lost.",
      fresh.length ? `New tables: ${fresh.join(", ")}.` : "",
      grew.length ? `Rows added: ${grew.join(", ")}.` : "",
      lostInstructions,
      focusViews.size ? health(on, focusViews) : "",
    ]
      .filter(Boolean)
      .join(" ");
    return { words, fails: 0 };
  } catch (e) {
    const msg = e instanceof No ? e.message : on ? fit(on, e) : (e as Error).message;
    return { words: `It fails on a copy of the store: ${msg}`, fails: 1 };
  } finally {
    on?.close();
  }
}

/** Command arguments for spawning the trial child process: works both from source (`bun try.ts`) and inside a
 * `bun build --compile` single binary (`/$bunfs/`, todo 293). */
export const trialSpawnArgs = (tryUrl: string, execPath = process.execPath) =>
  tryUrl.startsWith("file:///$bunfs/") ? [execPath] : [execPath, new URL(tryUrl).pathname];

/** Single-shot framed trial protocol on stdin/stdout: `[4-byte BE uint32 headerLen][UTF-8 JSON meta][raw bytes]`. */
export async function runTrialStdin(exit?: (code: number) => void) {
  const buf = await Bun.stdin.bytes();
  const headerLen = new DataView(buf.buffer, buf.byteOffset, 4).getUint32(0);
  const meta = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + headerLen))) as Omit<Task, "bytes">;
  const bytes = buf.subarray(4 + headerLen);
  process.stdout.write(JSON.stringify(runTrialInMemory({ ...meta, bytes })));
  exit?.(0);
}

/** Unquoted/quoted identifier tokens outside single-quoted string literals and comments, lowercased. */
function identifiers(sql: string) {
  const out: string[] = [];
  for (let i = 0; i < sql.length;) {
    const end = past(sql, i);
    const c = sql[i]!;
    if (end > i) {
      if (c === '"' || c === "`" || c === "[")
        out.push(
          sql
            .slice(i + 1, end - 1)
            .replaceAll(c + c, c)
            .toLowerCase(),
        );
      i = end;
    } else if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(i))![0];
      out.push(m.toLowerCase());
      i += m.length;
    } else {
      i++;
    }
  }
  return out;
}

const RETIRED_TABLES = new Set([
  "member_link",
  "member_account",
  "member_session",
  "trail_entry",
  "kept_file",
  "sweeping_file",
  "brought_forward",
  "assembly_code",
  "assembly_live",
  "assembly_seen",
]);

/** Extract the SQLite object type and name from a proven `create table if not exists <name>` or
 * `create [unique] index if not exists <name>` statement; `null` for anything else. */
function provenDdl(head: string[], text: string): { type: "table" | "index"; name: string } | null {
  const isTable =
    head[0] === "create" && head[1] === "table" && head[2] === "if" && head[3] === "not" && head[4] === "exists";
  const isIndex =
    head[0] === "create" && head[1] === "index" && head[2] === "if" && head[3] === "not" && head[4] === "exists";
  const isUniqueIndex =
    head[0] === "create" &&
    head[1] === "unique" &&
    head[2] === "index" &&
    head[3] === "if" &&
    head[4] === "not" &&
    head[5] === "exists";
  if (!isTable && !isIndex && !isUniqueIndex) return null;
  const m =
    /^create\s+(?:unique\s+)?(?:table|index)\s+if\s+not\s+exists\s+(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|([A-Za-z_][A-Za-z0-9_]*))/i.exec(
      text.replace(/^(?:\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)*/g, ""),
    );
  const name = m ? (m[1] ?? m[2] ?? m[3] ?? m[4]) : null;
  return name ? { type: isTable ? "table" : "index", name } : null;
}

/** Detect retired 0.3.x SQL references (internal table names, `link (token, who, label)` / `member_links.label`,
 * `doc_skill`) in retained assembly SQL without doing fragile text rewrites (todo 288, review 052 finding 1). */
function retiredReasons(code: string) {
  const reasons: string[] = [];
  const ids = identifiers(code);
  const badTables = [...new Set(ids.filter((id) => RETIRED_TABLES.has(id)))].sort();
  if (badTables.length) reasons.push(`references retired table(s): ${badTables.join(", ")}`);
  const stripped = code
    .replace(/'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase();
  if (/\bcreate\s+view\s+(?:if\s+not\s+exists\s+)?link\s*\([^)]*\blabel\b/.test(stripped))
    reasons.push("defines retired link (..., label): rewrite to link (token, who, agent)");
  else if (/\bfrom\s+member_links\b/.test(stripped) && /\blabel\b/.test(stripped))
    reasons.push("reads retired label from member_links: rewrite to link (token, who, agent)");
  if (/\bcreate\s+view\s+(?:if\s+not\s+exists\s+)?doc_skill\b/.test(stripped))
    reasons.push("defines retired doc_skill: rewrite to doc_instructions");
  return reasons;
}

/** Upgrade 0.3.16 assembly tables and retained code (live, waiting, and historical/revert-reachable) to 0.4.0's
 * `draft`/`version`/`tested`/`.migration.sql`/`instructions.sql` contract. Validates collisions, retired SQL, and
 * unclassified DDL/DML across every assembly BEFORE changing anything; throws an actionable report if any code needs
 * manual attention (todo 288; review 046 findings 8 & 9; review 052 finding 1). */
export function upgradeRetained(db: Database) {
  if (has(db, "catboat_assembly", "draft")) return;
  const rows = db
    .query<{ assembly: number; name: string; code: string; approved: string | null; isLive: number }, []>(
      `select c.assembly, c.name, c.code, a.approved,
         exists (select 1 from catboat_assembly_live l where l.assembly = c.assembly and l.name = c.name) isLive
       from catboat_assembly_code c join catboat_assembly a on a.id = c.assembly
       order by c.assembly, c.name`,
    )
    .all();
  const byAssembly = new Map<number, Set<string>>();
  for (const r of rows) {
    const set = byAssembly.get(r.assembly) ?? new Set();
    set.add(r.name);
    byAssembly.set(r.assembly, set);
  }
  const liveNames = new Set(
    db
      .query<{ name: string }, []>(`select name from catboat_assembly_live`)
      .all()
      .map((r) => r.name),
  );
  const issues: string[] = [];
  const labelOf = (r: { assembly: number; approved: string | null; isLive: number; name: string }) =>
    `assembly ${r.assembly} (${r.isLive ? "live" : r.approved == null ? "waiting" : "historical"}) ${r.name}`;

  // 1. Filename collision checks across every assembly AND live set (review 046, finding 9)
  for (const [id, names] of byAssembly) {
    for (const name of names) {
      if (name.endsWith(".step.sql")) {
        const target = `${name.slice(0, -".step.sql".length)}.migration.sql`;
        if (names.has(target)) issues.push(`assembly ${id}: collides on rename ${name} -> ${target}`);
      }
    }
    if (names.has("skill.sql") && names.has("instructions.sql"))
      issues.push(`assembly ${id}: collides on rename skill.sql -> instructions.sql`);
  }
  if (liveNames.has("skill.sql") && liveNames.has("instructions.sql"))
    issues.push(`live code: collides on rename skill.sql -> instructions.sql`);

  // 2. Inspect every retained *.sql file for retired 0.3.x SQL and proven-safe DDL splitting
  const updates: { assembly: number; name: string; code: string }[] = [];
  const waitingSplits: {
    assembly: number;
    oldName: string;
    migName: string;
    migCode: string;
    restCode: string | null;
  }[] = [];
  for (const r of rows) {
    if (!r.code || !r.name.endsWith(".sql")) continue;
    for (const reason of retiredReasons(r.code)) issues.push(`${labelOf(r)}: ${reason}`);
    if (r.name.endsWith(".step.sql") || r.name.endsWith(".migration.sql")) continue;
    let stmts;
    try {
      stmts = statements(r.code);
    } catch (e) {
      issues.push(`${labelOf(r)}: ${(e as Error).message}`);
      continue;
    }
    const keep: string[] = [];
    const ddl: { type: "table" | "index"; name: string; text: string }[] = [];
    for (const s of stmts) {
      if (remadeHead(s.head)) keep.push(s.text);
      else {
        const d = provenDdl(s.head, s.text);
        if (d) ddl.push({ ...d, text: s.text });
        else
          issues.push(
            `${labelOf(r)}: contains \`${statementKind(s.head)}\` that cannot be split automatically — move into a .migration.sql file before upgrading`,
          );
      }
    }
    if (!ddl.length) continue;
    if (r.approved != null) {
      // Approved (live or historical/revert-reachable): verify every created table/index already exists, then strip DDL
      const missing = ddl.filter(
        (d) => !db.query(`select 1 from sqlite_master where type = ? and lower(name) = lower(?)`).get(d.type, d.name),
      );
      if (missing.length) {
        issues.push(
          `${labelOf(r)}: declares ${missing.map((m) => `${m.type} ${m.name}`).join(", ")} not present in the store`,
        );
        continue;
      }
      updates.push({
        assembly: r.assembly,
        name: r.name,
        code: keep.length ? keep.join("\n\n") : "-- tables already created",
      });
    } else {
      // Waiting assembly: move proven DDL into <stem>.migration.sql (checking for collisions)
      const migName = `${r.name.slice(0, -".sql".length)}.migration.sql`;
      const names = byAssembly.get(r.assembly)!;
      if (names.has(migName) || names.has(`${r.name.slice(0, -".sql".length)}.step.sql`)) {
        issues.push(
          `${labelOf(r)}: cannot split tables into ${migName} because a migration of that name already exists`,
        );
        continue;
      }
      waitingSplits.push({
        assembly: r.assembly,
        oldName: r.name,
        migName,
        migCode: ddl.map((d) => d.text).join("\n"),
        restCode: keep.length ? keep.join("\n\n") : null,
      });
    }
  }
  if (issues.length) throw new Error(`Cannot upgrade retained assembly code:\n- ${issues.join("\n- ")}`);

  // 3. Apply schema renames & proven code updates atomically (caller `forward()` wraps in a transaction)
  dropViews(db);
  db.run(`
    alter table catboat_assembly rename column version to draft;
    alter table catboat_assembly rename column turn to version;
    alter table catboat_assembly rename column tried to tested;
    update catboat_assembly set fails = 0 where tested is not null and fails is null;
  `);
  if (!has(db, "catboat_assembly_seen", "draft")) {
    db.run(`
      alter table catboat_assembly_seen rename column version to draft;
      alter table catboat_assembly_seen rename column turn to version;
    `);
  }
  db.run(`
    create table catboat_assembly_code_now (
      assembly integer not null references catboat_assembly on delete cascade,
      name constraint "code is named as lists.sql, aisles.migration.sql, an-item.js or lists.css" check (
        name is not null and name glob '[a-z]*' and name not glob '*[^a-z0-9.-]*'
        and (name glob '*?.css' or name glob '*?.js' or name glob '*?.sql' or name glob '*?.html' or name glob '*?.md')),
      code text not null default '',
      since integer,
      primary key (assembly, name)
    );
    insert into catboat_assembly_code_now (assembly, name, code, since)
      select assembly, name, code, since from catboat_assembly_code;
    drop table catboat_assembly_code;
    alter table catboat_assembly_code_now rename to catboat_assembly_code;
  `);

  // Apply proven DDL splits before filename renames
  for (const u of updates)
    db.run(`update catboat_assembly_code set code = ? where assembly = ? and name = ?`, [u.code, u.assembly, u.name]);
  for (const s of waitingSplits) {
    if (s.restCode != null) {
      db.run(`update catboat_assembly_code set code = ? where assembly = ? and name = ?`, [
        s.restCode,
        s.assembly,
        s.oldName,
      ]);
      db.run(`insert into catboat_assembly_code (assembly, name, code) values (?, ?, ?)`, [
        s.assembly,
        s.migName,
        s.migCode,
      ]);
    } else {
      db.run(`update catboat_assembly_code set name = ?, code = ? where assembly = ? and name = ?`, [
        s.migName,
        s.migCode,
        s.assembly,
        s.oldName,
      ]);
    }
    db.run(`update catboat_assembly set tested = null, fails = null where id = ?`, [s.assembly]);
  }

  // Rename *.step.sql -> *.migration.sql and skill.sql -> instructions.sql across code, live, places, and forward history
  const renameName = (n: string) =>
    n.endsWith(".step.sql")
      ? `${n.slice(0, -".step.sql".length)}.migration.sql`
      : n === "skill.sql"
        ? "instructions.sql"
        : n;
  db.run(
    `update catboat_assembly_code set name = substr(name, 1, length(name) - 9) || '.migration.sql' where name glob '*.step.sql'`,
  );
  db.run(`update catboat_assembly_code set name = 'instructions.sql' where name = 'skill.sql'`);
  db.run(`update catboat_assembly_live set name = 'instructions.sql' where name = 'skill.sql'`);
  db.run(
    `update catboat_forward set name = substr(name, 1, length(name) - 9) || '.migration.sql'
     where name glob 'assembly *: *.step.sql'`,
  );
  for (const row of db
    .query<{ id: number; places: string }, []>(`select id, places from catboat_assembly where places is not null`)
    .all()) {
    const next = (JSON.parse(row.places) as string[]).map(renameName);
    db.run(`update catboat_assembly set places = ? where id = ?`, [JSON.stringify(next), row.id]);
  }
}
