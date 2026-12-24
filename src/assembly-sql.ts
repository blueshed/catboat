// Shared SQL validation, execution, error redaction, trial runner, and 0.3.16 retained-code migration for assemblies
// (`src/assemblies.ts` and `src/try.ts`, todo 273). One implementation ensures trials and approvals enforce the exact
// same rules.
import { Database } from "bun:sqlite";

import { twice as said } from "./attrs.ts";
import { BROWSER_SOURCES, PUBLIC_MODULES } from "./browser-modules.ts";
import { No, viewOf, type Who } from "./catboat.ts";
import { has, record } from "./forward.ts";
import { checkNames, docs, dropViews, enforceEncrypted } from "./members.ts";
import { workedOut } from "./needs.ts";
import { deepEqual } from "./patch.ts";
import { COMPUTE_MODULES } from "./public-modules.ts";
import { plain, seals } from "./seal.ts";
import { begins, past, remade, remadeHead, statementKind, statements, unquote } from "./sql.ts";
import { viewIn } from "./store.ts";
import { health } from "./touched.ts";

export type Task = {
  bytes: Uint8Array;
  assembly: Who;
  parts: string[];
  mark: string;
  seal?: string;
};
/** The code a draft would leave live, and what is live now, its web components and needs read here where its SQL is tried
 * elsewhere (`catboat/postgres`). */
export type Scripts = { live: [string, string][]; next: [string, string][]; compute: boolean };
export type Outcome = { words: string; fails: 0 | 1 };

/** How a statement begins that ends the transaction an assembly is run in, or opens another inside it, or reaches past
 * its store: a file beside it (the live store is one), or the server's SQLite, which a pragma may set for every store
 * it holds. A trial is of SQL nobody has approved. The `end` a trigger closes with isn't a statement (`begins`). */
const BARRED = ["attach", "vacuum", "begin", "commit", "end", "rollback", "savepoint", "release", "pragma"];

/** What an assembly that runs did on a copy of the store, in two lines: the first for the person who approves it, what became
 * of the rows and instructions; the second for whoever wrote it, what wasn't tried, and how the docs it changes are asked. */
export const ranWords = (did: {
  lost: string[];
  fresh: string[];
  grew: string[];
  unsaid: string;
  untried: string;
  asked: string;
}) =>
  [
    [
      "It runs on a copy of the store, and a start after it.",
      did.lost.length ? `Rows are lost: ${did.lost.join(", ")}.` : "No row is lost.",
      did.fresh.length ? `New tables: ${did.fresh.join(", ")}.` : "",
      did.grew.length ? `Rows added: ${did.grew.join(", ")}.` : "",
      did.unsaid,
    ],
    ["This tried neither its page nor what each member may write: Preview is where both are.", did.untried, did.asked],
  ]
    .map((line) => line.filter(Boolean).join(" "))
    .join("\n");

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
       where l.name glob '*.sql' and l.name not glob '*.step.sql' order by l.name`,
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
 * (in a trial), hides any kind or doc name not present in the SQL. One grouped scan checks both duplicate rows and
 * legacy inline `"fields":` objects, fetching rows only for flagged `(who, doc)` pairs (todo 250). */
export function findTwice(on: Database, redact = false) {
  const format = (doc: string, kind: string, key: string | number) => {
    if (!redact) return `${kind} ${key} is said twice in ${doc}, differently`;
    const view = viewOf(doc);
    const there = on.query(`select 1 from sqlite_master where type = 'view' and name = ?`).get(view);
    return `${written(on, kind) ? kind : "a thing"} is said twice in ${there ? `a doc of ${view}` : "a doc"}, differently`;
  };
  const hits = on
    .query<{ who: string | number; doc: string; kind: string; key: string | number; dup: number; inline: number }, []>(
      `select who, doc, kind, key,
              count(distinct coalesce(json(fields), 'null')) > 1 as dup,
              max(json(fields) like '%"fields":{%' or json(fields) like '%"fields":null%') as inline
       from docs where who not glob 'compute/*' -- a member's compute reads what they do: asked of them already
       group by who, doc, kind, key
       having dup or inline`,
    )
    .all();
  for (const h of hits) {
    if (!h.dup) continue;
    const view = viewIn(on, h.doc);
    const table = view ? `"${view}"` : "docs";
    const vals = on
      .query<{ fields: string | null }, [string | number, string, string, string | number]>(
        `select '' || json(fields) fields from ${table} where who = ? and doc = ? and kind = ? and key = ?`,
      )
      .all(h.who, h.doc, h.kind, h.key)
      .map((r) => (r.fields ? (JSON.parse(r.fields) as unknown) : null));
    if (vals.slice(1).some((v) => !deepEqual(vals[0], v))) return format(h.doc, h.kind, h.key);
  }
  const inlineDocs = new Map<string, [string | number, string]>();
  for (const h of hits) if (h.inline) inlineDocs.set(JSON.stringify([h.who, h.doc]), [h.who, h.doc]);
  for (const [who, doc] of inlineDocs.values()) {
    const view = viewIn(on, doc);
    const table = view ? `"${view}"` : "docs";
    const things = on
      .query<{ kind: string; key: string | number; fields: string | null }, [string | number, string]>(
        `select kind, key, '' || json(fields) fields from ${table} where who = ? and doc = ?`,
      )
      .all(who, doc)
      .map((r) => ({
        kind: r.kind,
        key: r.key,
        fields: r.fields ? (JSON.parse(r.fields) as Record<string, unknown>) : null,
      }));
    const t = said(things);
    if (t) return format(doc, t.kind, t.key);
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

const ALLOWED_CATBOAT = new Set(PUBLIC_MODULES.map((m) => `catboat/${m}`));
const OF_COMPUTE = new Set(COMPUTE_MODULES.map((m) => `catboat/${m}`));
const SIBLING = /^\.\/([a-z0-9.-]+\.js)$/;

/** What is wrong with the web components of some code, in words: each that uses macros or doesn't parse as a JS
 * module, imports from an unknown specifier or missing sibling, or what shows compute where there is none (`compute`),
 * imports a name a sibling doesn't export, or imports in a circle (runs inside the isolated trial subprocess with
 * `macro: false` — todo 248, review 060 finding 1). */
export async function faults(code: Map<string, string>, compute: boolean) {
  const from = new Map<string, string[]>();
  const valid = new Map<string, string>();
  const said: string[] = [];
  for (const [name, text] of code) {
    if (!name.endsWith(".js")) continue;
    try {
      const scanned = jsValidator.scan(text);
      const siblings: string[] = [];
      let bad = false;
      for (const { path } of scanned.imports) {
        if (OF_COMPUTE.has(path) && !compute) {
          said.push(`${name} imports ${path}, which shows a member's compute, and there is none here`);
          bad = true;
        }
        if (ALLOWED_CATBOAT.has(path)) continue;
        const m = SIBLING.exec(path);
        if (m) {
          if (!siblings.includes(m[1]!)) siblings.push(m[1]!);
        } else {
          said.push(
            `${name} doesn’t read as a script: a web component imports from catboat/… or from a script beside it, as ./fields.js: not ${path}`,
          );
          bad = true;
        }
      }
      from.set(name, siblings);
      if (!bad) valid.set(name, text);
    } catch (e) {
      said.push(`${name} doesn’t read as a script: ${(e as Error).message}`);
    }
  }
  const missing = new Set<string>();
  for (const [name, siblings] of from) {
    for (const there of siblings)
      if (!code.has(there)) {
        said.push(`${name} imports from ${there}, and there is no such web component`);
        missing.add(name);
      }
  }
  const inCircle = new Set<string>();
  for (const start of [...from.keys()].sort()) {
    const walk = (name: string, path: string[]) => {
      for (const there of from.get(name)!)
        if (there === start) {
          said.push(`${[...path, start].join(" imports from ")}, in a circle: none of them would run`);
          for (const n of path) inCircle.add(n);
        } else if (there > start && from.has(there) && !path.includes(there)) walk(there, [...path, there]);
    };
    walk(start, [start]);
  }
  const checkFiles: Record<string, string> = {};
  for (const [k, v] of Object.entries(BROWSER_SOURCES)) checkFiles[`/_cb${k}`] = v;
  const entrypoints: string[] = [];
  for (const [name, text] of valid) {
    checkFiles[`/${name}`] = text;
    if (!missing.has(name) && !inCircle.has(name) && from.get(name)!.every((s) => valid.has(s) && !missing.has(s)))
      entrypoints.push(`/${name}`);
  }
  if (entrypoints.length) {
    const built = await Bun.build({
      entrypoints,
      files: checkFiles,
      target: "browser",
      format: "esm",
      plugins: [
        {
          name: "catboat-lib",
          setup(b) {
            b.onResolve({ filter: /^catboat\// }, (a) => ({ path: `/_cb/${a.path.slice(8)}.ts` }));
          },
        },
      ],
      throw: false,
    });
    if (!built.success) {
      for (const err of built.logs) {
        const raw = err.message
          .replaceAll(/["'](?:\.\.\/)*_cb\/([^"']+)\.ts["']/g, '"catboat/$1"')
          .replaceAll(/["'](?:\.\.\/)+/g, '"');
        const file = err.position?.file?.replace(/^.*\//, "");
        said.push(file ? `${file}: ${raw}` : raw);
      }
    }
  }
  return said;
}

/** The first fault a draft brings, in its web components or its formulas: one that is live already isn't its own, but in
 * a needs file it writes. And, in words, what its formulas read that nothing says the value of. */
async function brings(live: Map<string, string>, next: Map<string, string>, compute: boolean) {
  /** The first of some files that the draft writes. */
  const own = (files: string[]) => files.find((file) => live.get(file) !== next.get(file));
  const was = new Set([...(await faults(live, compute)), ...workedOut(live).fails.map(({ why }) => why)]);
  const { fails, unsaid } = workedOut(next);
  const missing = new Set(unsaid.flatMap(({ files, what }) => (own(files) ? what : [])));
  const broken = fails.find(({ files, why }) => own(files) || !was.has(why));
  return {
    fault:
      (await faults(next, compute)).find((fault) => !was.has(fault)) ??
      (broken && `${own(broken.files) ?? broken.files[0]}: ${broken.why}`),
    untried: missing.size
      ? `What reads these wasn't worked out, as nothing here says what they hold: ${[...missing].join(", ")}.`
      : "",
  };
}

/** Whether compute is on: its rules say so, as its tables stay where it has been turned off since. */
export const computes = (on: Database) =>
  !!on.query(`select 1 from sqlite_master where name = 'catboat_cell_added'`).get();

/** Run an assembly trial on a serialized sanitized copy of the store (JS validation + SQL migrations/views/health),
 * returning a structured `Outcome` (`fails: 0 | 1`). Runs inside the stripped-env trial subprocess (review 060). */
export async function runTrialInMemory({ bytes, assembly, parts, mark, seal }: Task): Promise<Outcome> {
  let on: Database | undefined;
  try {
    on = Database.deserialize(bytes);
    const code = (q: string, ...at: Who[]) =>
      new Map(
        on!
          .query<{ name: string; code: string }, Who[]>(q)
          .all(...at)
          .map((c) => [c.name, c.code]),
      );
    const LIVE = `select l.name, c.code from catboat_assembly_live l join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name`;
    const compute = computes(on);
    const { fault: broken, untried } = await brings(
      code(`${LIVE} order by l.name`),
      code(
        `select name, code from catboat_assembly_code where assembly = ? and code <> ''
         union all ${LIVE} where l.name not in (select name from catboat_assembly_code where assembly = ?) order by 1`,
        assembly,
        assembly,
      ),
      compute,
    );
    if (broken) throw new No(broken);
    on.run(
      `delete from catboat_assembly_live where name in (select name from catboat_assembly_code where assembly = ? and code = '')`,
      [assembly],
    );
    on.run(
      `insert into catboat_assembly_live (name, assembly, since) select name, assembly, since from catboat_assembly_place
       where assembly = ? on conflict (name) do update set assembly = excluded.assembly`,
      [assembly],
    );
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
    // todo 268 (review 046, finding 17; review 054, finding 4): name only keys written as static SQL literals in
    // `doc_instructions`'s 4th (`key`) column; count every dynamic or computed key as `N other`.
    const staticInstructionKeys = literalInstructionKeys(beforeViews.get("doc_instructions"));
    const droppedInstructions = beforeInstructions.filter((k) => !afterInstructions.has(k));
    const droppedPublic = droppedInstructions.filter((k) => staticInstructionKeys.has(k));
    const droppedHidden = droppedInstructions.length - droppedPublic.length;
    const lostInstructions = droppedInstructions.length
      ? `instructions no longer says: ${[...droppedPublic, ...(droppedHidden ? [`${droppedHidden} other`] : [])].join(
          ", ",
        )}.`
      : "";
    const changed = new Set([...afterViews].flatMap(([name, sql]) => (beforeViews.get(name) === sql ? [] : name)));
    const asked = changed.size ? health(on, changed) : "";
    return { words: ranWords({ lost, fresh, grew, unsaid: lostInstructions, untried, asked }), fails: 0 };
  } catch (e) {
    const msg = e instanceof No ? e.message : on ? fit(on, e) : (e as Error).message;
    return { words: `It fails on a copy of the store: ${msg}`, fails: 1 };
  } finally {
    on?.close();
  }
}

/** Command arguments for spawning the trial child process: works both from source (`bun --no-env-file try.ts`) and
 * inside a `bun build --compile` single binary (`/$bunfs/`, todo 293, review 060). */
export const trialSpawnArgs = (tryUrl: string, execPath = process.execPath) =>
  tryUrl.startsWith("file:///$bunfs/") ? [execPath] : [execPath, "--no-env-file", new URL(tryUrl).pathname];

/** Single-shot framed trial protocol on stdin/stdout: `[4-byte BE uint32 headerLen][UTF-8 JSON meta][raw bytes]`. Where
 * the meta holds `Scripts` there are no bytes, and those alone are read. */
export async function runTrialStdin(exit?: (code: number) => void) {
  const buf = await Bun.stdin.bytes();
  const headerLen = new DataView(buf.buffer, buf.byteOffset, 4).getUint32(0);
  const meta = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + headerLen))) as Omit<Task, "bytes"> | Scripts;
  let outcome: Outcome;
  if ("live" in meta) {
    const { fault, untried } = await brings(new Map(meta.live), new Map(meta.next), meta.compute);
    outcome = fault ? { words: `It fails on a copy of the store: ${fault}`, fails: 1 } : { words: untried, fails: 0 };
  } else outcome = await runTrialInMemory({ ...meta, bytes: buf.subarray(4 + headerLen) });
  process.stdout.write(JSON.stringify(outcome));
  exit?.(0);
}

type Token = { kind: "id" | "str" | "num" | "sym"; value: string };

/** Tokenize SQL outside comments: identifiers (unquoted and quoted, lowercased), single-quoted strings, numbers, and
 * single punctuation symbols. */
function sqlTokens(sql: string): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < sql.length;) {
    const end = past(sql, i);
    const c = sql[i]!;
    if (end > i) {
      if (c === "'") out.push({ kind: "str", value: sql.slice(i + 1, end - 1).replaceAll("''", "'") });
      else if (c === '"' || c === "`" || c === "[")
        out.push({ kind: "id", value: unquote(sql.slice(i, end)).toLowerCase() });
      i = end;
    } else if (/\s/.test(c)) {
      i++;
    } else if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(i))![0];
      out.push({ kind: "id", value: m.toLowerCase() });
      i += m.length;
    } else if (/[0-9]/.test(c)) {
      const m = /^[0-9]+(?:\.[0-9]+)?/.exec(sql.slice(i))![0];
      out.push({ kind: "num", value: m });
      i += m.length;
    } else {
      out.push({ kind: "sym", value: c });
      i++;
    }
  }
  return out;
}

const SELECT_END = new Set(["from", "where", "union", "except", "intersect", "order", "limit"]);
const stepDepth = (d: number, t: Token) =>
  t.kind === "sym" ? (t.value === "(" ? d + 1 : t.value === ")" ? d - 1 : d) : d;

/** Literal string/numeric values written directly as the 4th (`key`) column of `doc_instructions` (todo 268,
 * review 054 finding 4). Only these keys may be named in trial prose; dynamic keys are counted as `N other`. */
export function literalInstructionKeys(viewSql: string | undefined) {
  const keys = new Set<string>();
  if (!viewSql) return keys;
  const tokens = sqlTokens(viewSql);
  let depth = 0;
  let i = 0;
  while (i < tokens.length && !(depth === 0 && tokens[i]!.kind === "id" && tokens[i]!.value === "as")) {
    depth = stepDepth(depth, tokens[i]!);
    i++;
  }
  for (i++; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (depth === 0 && t.kind === "id" && t.value === "select") {
      if (tokens[i + 1]?.kind === "id" && (tokens[i + 1]!.value === "distinct" || tokens[i + 1]!.value === "all")) i++;
      const cols: Token[][] = [[]];
      for (i++; i < tokens.length; i++) {
        const cur = tokens[i]!;
        if (depth === 0 && cur.kind === "sym" && cur.value === ",") {
          cols.push([]);
          continue;
        }
        if (
          depth === 0 &&
          ((cur.kind === "id" && SELECT_END.has(cur.value)) || (cur.kind === "sym" && cur.value === ";"))
        )
          break;
        depth = stepDepth(depth, cur);
        cols[cols.length - 1]!.push(cur);
      }
      const col = cols[3];
      if (
        col &&
        (col[0]?.kind === "str" || col[0]?.kind === "num") &&
        (col.length === 1 ||
          (col.length === 2 && col[1]!.kind === "id") ||
          (col.length === 3 && col[1]!.kind === "id" && col[1]!.value === "as" && col[2]!.kind === "id"))
      )
        keys.add(col[0].value);
    } else {
      depth = stepDepth(depth, t);
    }
  }
  return keys;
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
 * `doc_skill`) in retained assembly SQL using SQL tokenization so quoted identifiers and aliased joins are caught
 * (todo 288, review 052 finding 1, review 054 finding 5). */
function retiredReasons(code: string) {
  const reasons: string[] = [];
  const tokens = sqlTokens(code);
  const ids = tokens.filter((t) => t.kind === "id").map((t) => t.value);
  const badTables = [...new Set(ids.filter((id) => RETIRED_TABLES.has(id)))].sort();
  if (badTables.length) reasons.push(`references retired table(s): ${badTables.join(", ")}`);
  let linkLabel = false;
  let docSkill = false;
  let readsMemberLinks = false;
  const idAt = (idx: number) => (tokens[idx]?.kind === "id" ? tokens[idx].value : "");
  for (let i = 0; i < tokens.length; i++) {
    if (idAt(i) === "create" && idAt(i + 1) === "view") {
      let j = i + 2;
      if (idAt(j) === "if" && idAt(j + 1) === "not" && idAt(j + 2) === "exists") j += 3;
      if (tokens[j + 1]?.kind === "sym" && tokens[j + 1]!.value === ".") j += 2;
      const name = idAt(j);
      if (name === "doc_skill") docSkill = true;
      if (name === "link" && tokens[j + 1]?.kind === "sym" && tokens[j + 1]!.value === "(") {
        for (let k = j + 2; k < tokens.length && !(tokens[k]!.kind === "sym" && tokens[k]!.value === ")"); k++)
          if (idAt(k) === "label") linkLabel = true;
      }
    } else if (idAt(i) === "from" || idAt(i) === "join") {
      let j = i + 1;
      if (tokens[j + 1]?.kind === "sym" && tokens[j + 1]!.value === ".") j += 2;
      if (idAt(j) === "member_links") readsMemberLinks = true;
    }
  }
  if (linkLabel) reasons.push("defines retired link (..., label): rewrite to link (token, who, agent)");
  else if (readsMemberLinks && ids.includes("label"))
    reasons.push("reads retired label from member_links: rewrite to link (token, who, agent)");
  if (docSkill) reasons.push("defines retired doc_skill: rewrite to doc_instructions");
  return reasons;
}

/** Collect field names emitted by `json_object('field', ...)` in SQL files (excluding `key`, which stays `key`). */
function sqlFieldNames(sqlTexts: string[]) {
  const fields = new Set<string>(["me", "colour", "present", "yours", "ended"]);
  for (const sql of sqlTexts) {
    let i = 0;
    const lower = sql.toLowerCase();
    while ((i = lower.indexOf("json_object(", i)) >= 0) {
      i += "json_object(".length;
      let depth = 1;
      let arg = 0;
      while (i < sql.length && depth > 0) {
        const ch = sql[i]!;
        if (ch === "'" || ch === '"') {
          const end = past(sql, i);
          if (depth === 1 && arg % 2 === 0 && ch === "'") {
            const name = sql.slice(i + 1, end - 1).replaceAll("''", "'");
            if (/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(name) && name.toLowerCase() !== "key") fields.add(name);
          }
          i = end;
          continue;
        }
        if (ch === "(") depth++;
        else if (ch === ")") depth--;
        else if (ch === "," && depth === 1) arg++;
        i++;
      }
    }
  }
  return fields;
}

const NATIVE_HTML_ATTRS = new Set([
  "disabled",
  "hidden",
  "open",
  "checked",
  "selected",
  "readonly",
  "required",
  "value",
  "name",
  "type",
  "role",
  "title",
  "id",
  "class",
  "style",
  "href",
  "src",
  "alt",
  "part",
  "slot",
  "tabindex",
  "placeholder",
  "for",
  "action",
  "method",
  "key",
]);

const typedShim = (local: string) =>
  `\nfunction ${local}(field, write) {\n` +
  `  field.addEventListener("keydown", (e) => {\n` +
  `    if (e.key !== "Enter" || e.isComposing) return;\n` +
  `    const words = field.value.trim();\n` +
  `    if (words) void _catboat_sent(write(words), field);\n` +
  `  });\n` +
  `}\n`;

/** Strip `/* ... *\/` and (for JS) `// ...` comments while preserving string literals so comment mentions don't cause
 * false refusals (review 056, finding 4). */
function stripComments(code: string, js: boolean) {
  let out = "";
  for (let i = 0; i < code.length;) {
    const ch = code[i]!;
    if (ch === '"' || ch === "'" || (js && ch === "`")) {
      const start = i++;
      while (i < code.length && code[i] !== ch) {
        if (code[i] === "\\") i++;
        i++;
      }
      if (i < code.length) i++;
      out += code.slice(start, i);
      continue;
    }
    if (ch === "/" && code[i + 1] === "*") {
      const end = code.indexOf("*/", i + 2);
      i = end < 0 ? code.length : end + 2;
      out += " ";
      continue;
    }
    if (js && ch === "/" && code[i + 1] === "/") {
      const m = /[\r\n\u2028\u2029]/.exec(code.slice(i + 2));
      i = m ? i + 2 + m.index : code.length;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** Detect legacy positional `route(places, home, ...)` calls while allowing options-object `route({ ... places ... })`
 * in any key order (review 056, finding 4). */
function hasPositionalRoute(code: string) {
  const re = /(?<![.\w$])route\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    // skip `function route(` declarations
    if (/\bfunction\s+$/.test(code.slice(Math.max(0, m.index - 16), m.index))) continue;
    let i = m.index + m[0].length;
    while (i < code.length && /\s/.test(code[i]!)) i++;
    if (code[i] !== "{") return true;
    // check top-level keys inside the options object for `places`
    let depth = 1;
    let top = "";
    for (i++; i < code.length && depth > 0; i++) {
      const ch = code[i]!;
      if (ch === "{" || ch === "[" || ch === "(") depth++;
      else if (ch === "}" || ch === "]" || ch === ")") depth--;
      else if (depth === 1) top += ch;
    }
    if (!/\bplaces\s*(?:[:,]|$)/.test(top)) return true;
  }
  return false;
}

// Disable Bun macros natively so neither `scan()` nor `transformSync()` ever evaluates `with { type: "macro" }`,
// `assert { type: "macro" }`, or `macro:` specifiers on untrusted draft or upgraded JS (review 060, finding 1).
// (`@types/bun` types `macro` as `MacroMap`, omitting the runtime boolean `false`.)
const jsValidator = new Bun.Transpiler({ loader: "js", macro: false as never });

/** Pre-flight scan and proven-safe carry for a retained pre-0.4 JS or CSS file (todo 288; review 055 finding 1;
 * review 056 findings 3 & 4). */
function carryClientCode(name: string, code: string, fields: Set<string>): { next: string; issues: string[] } {
  const issues: string[] = [];
  const isCss = name.endsWith(".css");
  const stripped = stripComments(code, !isCss);
  if (/\blightsail\b/i.test(stripped)) issues.push(`uses retired lightsail name — update to catboat before upgrading`);
  if (isCss) {
    let next = code;
    for (const f of fields) {
      // Rewrite only proven custom-element (`a-note[done]`, `a-note[done = "1"]`) and `:host([done])` selectors so
      // native HTML selectors like `button[disabled]` are never altered (review 056, finding 3).
      next = next.replaceAll(
        new RegExp(`((?:[a-z][a-z0-9]*-[a-z0-9-]*|:host\\()\\s*\\[)${f}(\\s*[\\]~=|^$*])`, "g"),
        `$1data-${f.toLowerCase()}$2`,
      );
      if (!NATIVE_HTML_ATTRS.has(f.toLowerCase())) {
        const afterStripped = stripComments(next, false);
        if (new RegExp(`\\[${f}\\s*[\\]~=|^$*]`).test(afterStripped))
          issues.push(`ambiguous CSS attribute selector [${f}] — update to [data-${f.toLowerCase()}] before upgrading`);
      }
    }
    return { next, issues };
  }
  if (/\.\b(?:names|named)\s*\(/.test(stripped))
    issues.push(`uses retired Thing.names()/named() — update to setName()/nameOf() before upgrading`);
  if (hasPositionalRoute(stripped))
    issues.push(`uses positional route() — update to route({ places, home, beside, opened }) before upgrading`);
  if (/\.\bedits\s*\((?!\s*\{)/.test(stripped))
    issues.push(`uses positional Thing.edits() — update to edits({ field, name, read, shown }) before upgrading`);
  // Refuse ambiguous DOM attribute queries (e.g. `querySelector("a-note[done]")` or `el.hasAttribute("done")`)
  // for non-native doc fields so old field reads never survive silently (review 056, finding 3).
  for (const f of fields) {
    if (new RegExp(`\\b(?:querySelector(?:All)?|closest|matches)\\s*\\([^)]*\\[${f}\\s*[\\]~=|^$*]`).test(stripped))
      issues.push(`reads field [${f}] in DOM selector — update to [data-${f.toLowerCase()}] before upgrading`);
    if (
      !NATIVE_HTML_ATTRS.has(f.toLowerCase()) &&
      new RegExp(`(?<!\\bthis)\\.(?:getAttribute|hasAttribute)\\(\\s*(["'])${f}\\1\\s*\\)`).test(stripped)
    )
      issues.push(`reads field "${f}" on non-this element — update to "data-${f.toLowerCase()}" before upgrading`);
  }
  if (issues.length) return { next: code, issues };

  let next = code;
  const prepends: string[] = [];
  const typedLocals: string[] = [];
  next = next.replace(
    /^[ \t]*import\s*\{([^}]*)\}\s*from\s*["']catboat\/thing["'];?[ \t]*\n?/gm,
    (full, list: string) => {
      const specs = list
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const kept: string[] = [];
      for (const spec of specs) {
        const tm = /^typed(?:\s+as\s+(\w+))?$/.exec(spec);
        if (tm) typedLocals.push(tm[1] ?? "typed");
        else kept.push(spec);
      }
      if (!typedLocals.length) return full;
      return kept.length ? `import { ${kept.join(", ")} } from "catboat/thing";\n` : "";
    },
  );
  if (typedLocals.length) {
    prepends.push(`import { sent as _catboat_sent } from "catboat/thing";`);
    for (const local of new Set(typedLocals)) next = `${next.trimEnd()}\n${typedShim(local)}`;
  }
  const hasCatboatBinding =
    /\b(?:const|let|var|function|class)\s+catboat\b|\bimport\s+(?:catboat\b|\*\s+as\s+catboat\b|\{[^}]*\bas\s+catboat\b)/.test(
      stripped,
    );
  if (!hasCatboatBinding && /\bcatboat\b/.test(stripped.replace(/["']catboat\/[^"']*["']/g, ""))) {
    prepends.push(
      `import * as _ct from "catboat/thing";`,
      `import * as _cr from "catboat/route";`,
      `import * as _cs from "catboat/said";`,
      `import * as _cq from "catboat/qr";`,
      `const catboat = { ..._ct, ..._cr, ..._cs, ..._cq };`,
    );
  }
  for (const f of fields)
    next = next.replaceAll(
      new RegExp(`(\\bthis\\.(?:getAttribute|hasAttribute)\\(\\s*)(["'])${f}\\2(\\s*\\))`, "g"),
      `$1$2data-${f.toLowerCase()}$2$3`,
    );
  if (prepends.length) next = `${prepends.join("\n")}\n${next}`;
  if (next !== code) {
    try {
      jsValidator.transformSync(next);
    } catch (e) {
      issues.push(`carried module failed syntax validation: ${(e as Error).message}`);
      return { next: code, issues };
    }
  }
  return { next, issues };
}

/** Read-only pre-flight check run BEFORE `history()` or any table rename so a store that cannot be upgraded stays
 * untouched in its 0.3.x shape (review 063, finding 2). Checks only fatal incompatibilities that the 0.4 table schema
 * itself cannot hold (.html/.md leftovers and live/waiting skill.sql + instructions.sql collisions); un-carriable
 * 0.3.x live/waiting code is set aside cleanly inside `upgradeRetained`, and historical assemblies are left as text. */
export function preflightRetainedUpgrade(db: Database) {
  const hasCatboat = has(db, "catboat_assembly");
  const assemblyTable = hasCatboat ? "catboat_assembly" : has(db, "assembly") ? "assembly" : null;
  if (!assemblyTable) return;
  if (has(db, assemblyTable, "draft")) return;
  const codeTable = hasCatboat ? "catboat_assembly_code" : "assembly_code";
  const liveTable = hasCatboat ? "catboat_assembly_live" : "assembly_live";
  if (!has(db, codeTable) || !has(db, liveTable)) return;

  const rows = db
    .query<{ assembly: number; name: string; approved: string | null; isLive: number }, []>(
      `select c.assembly, c.name, a.approved,
         exists (select 1 from "${liveTable}" l where l.assembly = c.assembly and l.name = c.name) isLive
       from "${codeTable}" c join "${assemblyTable}" a on a.id = c.assembly
       order by c.assembly, c.name`,
    )
    .all();
  const issues: string[] = [];
  const labelOf = (r: { assembly: number; approved: string | null; isLive: number; name: string }) =>
    `assembly ${r.assembly} (${r.isLive ? "live" : r.approved == null ? "waiting" : "historical"}) ${r.name}`;
  const waitingByAssembly = new Map<number, Set<string>>();
  for (const r of rows) {
    if (r.name.endsWith(".html") || r.name.endsWith(".md"))
      issues.push(
        `${labelOf(r)}: pre-0.2.0 .html/.md leftover is no longer supported in 0.4.0 — remove it before upgrading`,
      );
    if (r.approved == null) {
      const set = waitingByAssembly.get(r.assembly) ?? new Set();
      set.add(r.name);
      waitingByAssembly.set(r.assembly, set);
    }
  }
  for (const [id, names] of waitingByAssembly) {
    if (names.has("skill.sql") && names.has("instructions.sql"))
      issues.push(`assembly ${id}: collides on rename skill.sql -> instructions.sql`);
  }
  const liveNames = new Set(
    db
      .query<{ name: string }, []>(`select name from "${liveTable}"`)
      .all()
      .map((r) => r.name),
  );
  if (liveNames.has("skill.sql") && liveNames.has("instructions.sql"))
    issues.push(`live code: collides on rename skill.sql -> instructions.sql`);
  if (issues.length) throw new Error(`Cannot upgrade retained assembly code:\n- ${issues.join("\n- ")}`);
}

/** Upgrade 0.3.16 assembly tables and retained code to 0.4.0's `draft`/`version`/`tested`/`.migration.sql`/
 * `instructions.sql` contract (todo 288; reviews 046, 052, 055, 056, 063):
 * - Runs `preflightRetainedUpgrade` first so fatal structural conflicts never mutate a 0.3.x store (review 063, 2).
 * - Leaves `historical` (already replaced) assembly code untouched as text rather than refusing it (review 063, 3).
 * - Carries proven-safe live and waiting 0.3.x code automatically.
 * - If any live file cannot be carried automatically, keeps every data row intact, removes live code into a single
 *   waiting draft (`fails = 1`) holding the original files verbatim and listing each reason in `tested`, so the app
 *   starts on blank instead of deadlocking between 0.3.16 and 0.4.x (review 063, 1).
 * - If a waiting draft cannot be carried automatically, keeps its original files verbatim, advances `draft`, clears
 *   `catboat_assembly_seen`, and records the reasons in `tested` with `fails = 1`. */
export function upgradeRetained(db: Database) {
  preflightRetainedUpgrade(db);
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
  const labelOf = (r: { assembly: number; approved: string | null; isLive: number; name: string }) =>
    `assembly ${r.assembly} (${r.isLive ? "live" : "waiting"}) ${r.name}`;

  const liveIssues: string[] = [];
  const waitingIssues = new Map<number, string[]>();
  const addIssue = (r: { assembly: number; approved: string | null; isLive: number; name: string }, reason: string) => {
    // Historical (already replaced) rows never block upgrade (review 063, finding 3).
    if (!r.isLive && r.approved != null) return;
    const msg = `${labelOf(r)}: ${reason}`;
    if (r.isLive) liveIssues.push(msg);
    else {
      const list = waitingIssues.get(r.assembly) ?? [];
      list.push(msg);
      waitingIssues.set(r.assembly, list);
    }
  };

  // Scope field names to live SQL plus each assembly's own SQL so historical-only fields never leak into other
  // assemblies (review 056, finding 3).
  const liveSqlTexts = rows.filter((r) => r.isLive && r.name.endsWith(".sql") && r.code).map((r) => r.code);
  const fieldsByAssembly = new Map<number, Set<string>>();
  const fieldsFor = (id: number) => {
    let f = fieldsByAssembly.get(id);
    if (!f) {
      f = sqlFieldNames([
        ...liveSqlTexts,
        ...rows.filter((r) => r.assembly === id && r.name.endsWith(".sql") && r.code).map((r) => r.code),
      ]);
      fieldsByAssembly.set(id, f);
    }
    return f;
  };
  const liveUpdates: { assembly: number; name: string; code: string }[] = [];
  const historicalUpdates: { assembly: number; name: string; code: string }[] = [];
  const liveClientUpdates: { assembly: number; name: string; code: string }[] = [];
  const historicalClientUpdates: { assembly: number; name: string; code: string }[] = [];
  const waitingClientUpdates: { assembly: number; name: string; code: string }[] = [];
  const waitingSplits: {
    assembly: number;
    oldName: string;
    migName: string;
    migCode: string;
    restCode: string | null;
  }[] = [];
  const rewrittenWaiting = new Set<number>();

  // Inspect live and waiting rows for issues; historical (already replaced) rows apply proven-safe carries/splits
  // when clean (so reverts stay sound) and are left untouched as text when they have issues (review 063, finding 3).
  for (const r of rows) {
    const isHistorical = !r.isLive && r.approved != null;
    if (r.name.endsWith(".migration.sql"))
      addIssue(r, "pre-0.4.0 store already has a .migration.sql file (which becomes run-once in 0.4.0)");
    if (r.approved == null && (r.name.endsWith(".step.sql") || r.name === "skill.sql"))
      rewrittenWaiting.add(r.assembly);
    if (r.code && (r.name.endsWith(".js") || r.name.endsWith(".css"))) {
      const carried = carryClientCode(r.name, r.code, fieldsFor(r.assembly));
      for (const reason of carried.issues) addIssue(r, reason);
      if (!carried.issues.length && carried.next !== r.code) {
        if (r.isLive) liveClientUpdates.push({ assembly: r.assembly, name: r.name, code: carried.next });
        else if (isHistorical) historicalClientUpdates.push({ assembly: r.assembly, name: r.name, code: carried.next });
        else {
          waitingClientUpdates.push({ assembly: r.assembly, name: r.name, code: carried.next });
          rewrittenWaiting.add(r.assembly);
        }
      }
      continue;
    }
    if (!r.code || !r.name.endsWith(".sql") || r.name.endsWith(".migration.sql")) continue;
    let fileHasIssue = false;
    try {
      const reasons = retiredReasons(r.code);
      if (reasons.length) fileHasIssue = true;
      for (const reason of reasons) addIssue(r, reason);
    } catch (e) {
      addIssue(r, (e as Error).message);
      continue;
    }
    if (r.name.endsWith(".step.sql")) continue;
    const stmts = statements(r.code);
    const keep: string[] = [];
    const ddl: { type: "table" | "index"; name: string; text: string }[] = [];
    for (const s of stmts) {
      if (remadeHead(s.head)) keep.push(s.text);
      else {
        const d = provenDdl(s.head, s.text);
        if (d) ddl.push({ ...d, text: s.text });
        else {
          fileHasIssue = true;
          addIssue(r, `contains \`${statementKind(s.head)}\` that cannot be split automatically`);
        }
      }
    }
    if (!ddl.length) continue;
    if (r.approved != null) {
      const missing = ddl.filter(
        (d) => !db.query(`select 1 from sqlite_master where type = ? and lower(name) = lower(?)`).get(d.type, d.name),
      );
      if (missing.length) {
        addIssue(r, `declares ${missing.map((m) => `${m.type} ${m.name}`).join(", ")} not present in the store`);
        continue;
      }
      if (!fileHasIssue) {
        const update = {
          assembly: r.assembly,
          name: r.name,
          code: keep.length ? keep.join("\n\n") : "-- tables already created",
        };
        if (r.isLive) liveUpdates.push(update);
        else historicalUpdates.push(update);
      }
    } else {
      // Waiting assembly: move proven DDL into <stem>.migration.sql (checking for collisions). If `r.name` is
      // currently live and had only DDL, keep `r.name` as `''` so approving removes the old live file and reverting
      // restores it (review 054, finding 1).
      const migName = `${r.name.slice(0, -".sql".length)}.migration.sql`;
      const names = byAssembly.get(r.assembly)!;
      if (names.has(`${r.name.slice(0, -".sql".length)}.step.sql`) || names.has(migName)) {
        addIssue(r, `cannot split tables into ${migName} because a migration of that name already exists`);
        continue;
      }
      waitingSplits.push({
        assembly: r.assembly,
        oldName: r.name,
        migName,
        migCode: ddl.map((d) => d.text).join("\n"),
        restCode: keep.length ? keep.join("\n\n") : liveNames.has(r.name) ? "" : null,
      });
      rewrittenWaiting.add(r.assembly);
    }
  }

  // Apply schema renames atomically (caller `forward()` wraps in a transaction).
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
        and (name glob '*?.css' or name glob '*?.js' or name glob '*?.sql')),
      code text not null default '',
      since integer,
      primary key (assembly, name)
    );
    insert into catboat_assembly_code_now (assembly, name, code, since)
      select assembly, name, code, since from catboat_assembly_code;
    drop table catboat_assembly_code;
    alter table catboat_assembly_code_now rename to catboat_assembly_code;
  `);

  const renameName = (n: string) =>
    n.endsWith(".step.sql")
      ? `${n.slice(0, -".step.sql".length)}.migration.sql`
      : n === "skill.sql"
        ? "instructions.sql"
        : n;

  if (liveIssues.length) {
    // Set aside ALL currently live files together into one waiting draft so no partial/broken live set remains
    // (dangling SQL views or relative JS imports), keeping every data row intact (review 063, finding 1).
    // Apply proven-safe carries (stripped DDL, data-*, imports) into the draft copies so only the listed files
    // need attention, omit *.step.sql files that already ran (so approval never re-runs them), and keep the issue
    // list in `says` (not only `tested`, which the next edit overwrites).
    const liveCarried = new Map<string, string>();
    for (const u of liveUpdates) liveCarried.set(`${u.assembly}:${u.name}`, u.code);
    for (const u of liveClientUpdates) liveCarried.set(`${u.assembly}:${u.name}`, u.code);
    const liveFiles = rows.filter((r) => r.isLive && !r.name.endsWith(".step.sql"));
    const owner = has(db, "member")
      ? (db.query<{ id: number }, []>(`select id from member order by id limit 1`).get()?.id ?? null)
      : null;
    const maxVersion = db.query<{ v: number }, []>(`select coalesce(max(version), 0) v from catboat_assembly`).get()!.v;
    const note = `Set aside from 0.3.x upgrade (fix these files for 0.4 before approving):\n- ${liveIssues.join("\n- ")}`;
    const draftId = Number(
      db.run(`insert into catboat_assembly (says, by, tested, fails, against) values (?, ?, ?, 1, ?)`, [
        note,
        owner,
        note,
        maxVersion,
      ]).lastInsertRowid,
    );
    const taken = new Set<string>();
    for (const f of liveFiles) {
      const target = renameName(f.name);
      const name = taken.has(target) ? f.name : target;
      taken.add(name);
      const code = liveCarried.get(`${f.assembly}:${f.name}`) ?? f.code;
      db.run(`insert into catboat_assembly_code (assembly, name, code) values (?, ?, ?)`, [draftId, name, code]);
    }
    db.run(`delete from catboat_assembly_live`);
  } else {
    // Apply proven DDL splits and carried JS/CSS updates on live code; record stripped approved tables so
    // `blank:out` refuses export (review 054, finding 7).
    for (const u of liveUpdates) {
      db.run(`update catboat_assembly_code set code = ? where assembly = ? and name = ?`, [u.code, u.assembly, u.name]);
      record(db, `assembly ${u.assembly}: ${u.name} (tables)`);
    }
    for (const u of liveClientUpdates)
      db.run(`update catboat_assembly_code set code = ? where assembly = ? and name = ?`, [u.code, u.assembly, u.name]);
  }

  // Apply proven DDL splits and carried JS/CSS updates on clean historical rows regardless of live set-aside.
  for (const u of historicalUpdates) {
    db.run(`update catboat_assembly_code set code = ? where assembly = ? and name = ?`, [u.code, u.assembly, u.name]);
    record(db, `assembly ${u.assembly}: ${u.name} (tables)`);
  }
  for (const u of historicalClientUpdates)
    db.run(`update catboat_assembly_code set code = ? where assembly = ? and name = ?`, [u.code, u.assembly, u.name]);

  // Waiting drafts: apply proven carries/splits for clean files even when a sibling file in the same draft has
  // issues, so only the listed files need attention.
  for (const u of waitingClientUpdates)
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
  }
  for (const [id, list] of waitingIssues) {
    const note = `Set aside from 0.3.x upgrade (fix these files for 0.4 before approving):\n- ${list.join("\n- ")}`;
    db.run(
      `update catboat_assembly set draft = draft + 1, says = coalesce(nullif(says, '') || char(10, 10), '') || ?, tested = ?, fails = 1 where id = ?`,
      [note, note, id],
    );
    db.run(`delete from catboat_assembly_seen where assembly = ?`, [id]);
  }
  // Any clean waiting draft whose files were rewritten during upgrade advances its `draft` revision and clears prior
  // approval/preview evidence so stale `{ draft, version }` approvals and Try visits are refused (review 054, finding 3).
  for (const id of rewrittenWaiting) {
    if (waitingIssues.has(id)) continue;
    db.run(`update catboat_assembly set draft = draft + 1, tested = null, fails = null where id = ?`, [id]);
    db.run(`delete from catboat_assembly_seen where assembly = ?`, [id]);
  }

  // Rename *.step.sql -> *.migration.sql and skill.sql -> instructions.sql where no collision exists in the same
  // assembly (historical assemblies may hold both names; leave colliding historical rows untouched).
  db.run(
    `update catboat_assembly_code set name = substr(name, 1, length(name) - 9) || '.migration.sql'
     where name glob '*.step.sql'
       and not exists (
         select 1 from catboat_assembly_code c2
         where c2.assembly = catboat_assembly_code.assembly
           and c2.name = substr(catboat_assembly_code.name, 1, length(catboat_assembly_code.name) - 9) || '.migration.sql'
       )`,
  );
  db.run(
    `update catboat_assembly_code set name = 'instructions.sql'
     where name = 'skill.sql'
       and not exists (
         select 1 from catboat_assembly_code c2
         where c2.assembly = catboat_assembly_code.assembly and c2.name = 'instructions.sql'
       )`,
  );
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

/** Check whether reverting the latest approved assembly would restore un-carriable 0.3.x SQL/JS/CSS that was left
 * untouched during upgrade (todo 308, review 063 finding 3, review 065 findings 1 & 6). Reads
 * `catboat_revert_restoring` so it inspects the exact rows `catboat_revert_assembly` restores, and checks only
 * explicit incompatibilities (avoiding false positives on valid 0.4 strings like `"catboat"` or CSS `a-row[hidden]`). */
export function revertIssues(on: Database): string[] {
  const restoring = on
    .query<{ name: string; code: string; from_id: number | null }, []>(
      `select name, code, from_id from catboat_revert_restoring order by name`,
    )
    .all();
  if (!restoring.length) return [];
  const liveSqlTexts = on
    .query<{ code: string }, []>(
      `select c.code from catboat_assembly_live l join catboat_assembly_code c
       on c.assembly = l.assembly and c.name = l.name where l.name glob '*.sql' and l.name not glob '*.step.sql' and c.code <> ''`,
    )
    .all()
    .map((r) => r.code);
  const restoredSql = restoring.filter((r) => r.name.endsWith(".sql") && r.code).map((r) => r.code);
  const fields = sqlFieldNames([...liveSqlTexts, ...restoredSql]);
  const issues: string[] = [];
  for (const r of restoring) {
    if (!r.code) continue;
    const where = `assembly ${r.from_id} ${r.name}`;
    if (r.name.endsWith(".js") || r.name.endsWith(".css")) {
      const carried = carryClientCode(r.name, r.code, fields);
      for (const reason of carried.issues) issues.push(`${where}: ${reason}`);
      if (
        r.name.endsWith(".js") &&
        /\bimport\s*\{[^}]*\btyped\b[^}]*\}\s*from\s*["']catboat\/thing["']/.test(stripComments(r.code, true))
      )
        issues.push(`${where}: uses retired typed() import — update to <form> + FormData + sent() before reverting`);
      continue;
    }
    try {
      for (const reason of retiredReasons(r.code)) issues.push(`${where}: ${reason}`);
      for (const s of statements(r.code))
        if (!remadeHead(s.head))
          issues.push(`${where}: contains \`${statementKind(s.head)}\` that does not belong in live .sql`);
    } catch (e) {
      issues.push(`${where}: ${(e as Error).message}`);
    }
  }
  return issues;
}
