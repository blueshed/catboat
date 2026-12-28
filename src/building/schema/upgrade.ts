// A 0.3.x store's assemblies brought to 0.4: its tables named anew, and the code they hold carried where that is
// safe, or set aside, saying why, for a person to mend. Kept apart from what every start runs, to go with 0.3.x.
import type { Database } from "bun:sqlite";

import { dropViews, has, record } from "../../store/sqlite/migrations.ts";
import { notRemade, statements, tokens, unquote } from "../../store/sqlite/sql.ts";
import { jsValidator } from "../trial/trial.ts";

/** A file an assembly of 0.3.x holds: `live`, in an assembly still `waiting`, or `historical`, replaced since. */
type Kept = { assembly: number; name: string; code: string; state: "live" | "waiting" | "historical" };

/** Every file a store's assemblies hold, in the tables of either name. */
const keptIn = (db: Database, assembly: "assembly" | "catboat_assembly") =>
  db
    .query<Kept, []>(
      `select c.assembly, c.name, c.code,
         case when l.name is not null then 'live' when a.approved is null then 'waiting' else 'historical' end state
       from ${assembly}_code c join ${assembly} a on a.id = c.assembly
       left join ${assembly}_live l on l.assembly = c.assembly and l.name = c.name
       order by c.assembly, c.name`,
    )
    .all();

const called = ({ assembly, state, name }: Kept) => `assembly ${assembly} (${state}) ${name}`;

/** Refuse a store that 0.4's tables can't hold, before anything of it is changed: one 0.3.16 hasn't brought forward; or a
 * file kept as `.html` or `.md`, or two that would have one name. Code only written the old way is no reason:
 * `upgradeRetained` carries it, or sets it aside. */
export function preflightRetainedUpgrade(db: Database) {
  if (!has(db, "assembly_live")) return;
  if (!has(db, "assembly", "places"))
    throw new Error("This store is from before 0.3.16: start it on 0.3.16 first, then on this version");
  const kept = keptIn(db, "assembly");
  const issues = kept
    .filter((k) => /\.(html|md)$/.test(k.name))
    .map(
      (k) => `${called(k)}: pre-0.2.0 .html/.md leftover is no longer supported in 0.4.0 — remove it before upgrading`,
    );
  const together = Map.groupBy(
    kept.filter((k) => k.state !== "historical"),
    (k) => (k.state === "live" ? "live code" : `assembly ${k.assembly}`),
  );
  for (const [where, files] of together)
    if (["skill.sql", "instructions.sql"].every((name) => files.some((k) => k.name === name)))
      issues.push(`${where}: collides on rename skill.sql -> instructions.sql`);
  if (issues.length) throw new Error(`Cannot upgrade retained assembly code:\n- ${issues.join("\n- ")}`);
}

/** Bring its tables and code to 0.4's: a draft, a version, what was tested, and migrations of their own.
 *
 * A file that can be carried is, whoever holds it. One that can't is kept as it is, and where it matters a person is
 * told why, in what its assembly says: a waiting one fails until it is written again; and where one of the live files
 * can't, all of them are taken from the page into one waiting assembly, so the app starts, with every row it had, on
 * the blank page. One replaced since is only history, and stops nothing. */
export function upgradeRetained(db: Database) {
  if (has(db, "catboat_assembly", "draft")) return;
  const kept = keptIn(db, "catboat_assembly");
  const live = kept.filter((k) => k.state === "live");
  const sqlOf = (files: Kept[]) => files.filter((k) => k.name.endsWith(".sql")).map((k) => k.code);
  const carried = new Map<Kept, Carried>();
  for (const files of Map.groupBy(kept, (k) => k.assembly).values()) {
    // a field is one the live SQL says, or the assembly's own: another's says nothing of this one's scripts
    const fields = fieldNames([...sqlOf(live), ...sqlOf(files)]);
    const names = new Set(files.map((k) => k.name));
    for (const k of files) carried.set(k, carry(db, k, names, fields));
  }
  const issuesOf = (files: Kept[]) =>
    files.flatMap((k) => carried.get(k)!.issues.map((issue) => `${called(k)}: ${issue}`));
  const setAside = (issues: string[]) =>
    `Set aside from 0.3.x upgrade (fix these files for 0.4 before approving):\n- ${issues.join("\n- ")}`;

  dropViews(db);
  db.run(`
    alter table catboat_assembly rename column version to draft;
    alter table catboat_assembly rename column turn to version;
    alter table catboat_assembly rename column tried to tested;
    update catboat_assembly set fails = 0 where tested is not null and fails is null;
  `);
  if (!has(db, "catboat_assembly_seen", "draft"))
    db.run(`
      alter table catboat_assembly_seen rename column version to draft;
      alter table catboat_assembly_seen rename column turn to version;
    `);

  const liveIssues = issuesOf(live);
  if (liveIssues.length) {
    const note = setAside(liveIssues);
    const { lastInsertRowid: draft } = db.run(
      `insert into catboat_assembly (says, by, tested, fails, against)
       select ?1, (select min(id) from member), ?1, 1, (select coalesce(max(version), 0) from catboat_assembly)`,
      [note],
    );
    // a step has run: approved again, it would run twice
    for (const k of live.filter((k) => !k.name.endsWith(".step.sql"))) {
      const { code, issues } = carried.get(k)!;
      db.run(`insert into catboat_assembly_code (assembly, name, code) values (?, ?, ?)`, [
        draft,
        k.name,
        issues.length ? k.code : code,
      ]);
    }
    db.run(`delete from catboat_assembly_live`);
  }

  for (const [k, { code, tables, issues }] of carried) {
    if (issues.length || code === k.code || (k.state === "live" && liveIssues.length)) continue;
    // a file with nothing left in it goes, but where it takes a live one away
    if (code || live.some((l) => l.name === k.name))
      db.run(`update catboat_assembly_code set code = ? where assembly = ? and name = ?`, [code, k.assembly, k.name]);
    else db.run(`delete from catboat_assembly_code where assembly = ? and name = ?`, [k.assembly, k.name]);
    if (!tables) continue;
    if (k.state === "waiting")
      db.run(`insert into catboat_assembly_code (assembly, name, code) values (?, ?, ?)`, [
        k.assembly,
        migrationOf(k.name),
        tables,
      ]);
    // the tables it says no more, so it isn't taken out to a folder as if it were whole
    else record(db, `assembly ${k.assembly}: ${k.name} (tables)`);
  }

  // a waiting assembly changed is another draft, to be looked at, and tried, again
  const waiting = kept.filter((k) => k.state === "waiting");
  for (const [id, files] of Map.groupBy(waiting, (k) => k.assembly)) {
    const issues = issuesOf(files);
    const changed = files.some((k) => carried.get(k)!.code !== k.code || /^skill\.sql$|\.step\.sql$/.test(k.name));
    if (!issues.length && !changed) continue;
    db.run(`delete from catboat_assembly_seen where assembly = ?`, [id]);
    db.run(`update catboat_assembly set draft = draft + 1, tested = null, fails = null where id = ?`, [id]);
    if (issues.length)
      db.run(
        `update catboat_assembly set says = coalesce(nullif(says, '') || char(10, 10), '') || ?1, tested = ?1, fails = 1
         where id = ?2`,
        [setAside(issues), id],
      );
  }

  // named as 0.4 names them, but where one replaced since holds both names
  db.run(`
    update or ignore catboat_assembly_code set name = substr(name, 1, length(name) - 9) || '.migration.sql'
      where name glob '*.step.sql';
    update or ignore catboat_assembly_code set name = 'instructions.sql' where name = 'skill.sql';
    update catboat_assembly_live set name = 'instructions.sql' where name = 'skill.sql';
    update catboat_forward set name = substr(name, 1, length(name) - 9) || '.migration.sql' where name glob 'assembly *: *.step.sql';
    update catboat_assembly set places =
      replace(replace(places, '.step.sql"', '.migration.sql"'), '"skill.sql"', '"instructions.sql"');
  `);
}

/** What 0.4 makes of a file: its code; the tables and indexes taken out of it; and what can't be carried. */
type Carried = { code: string; tables: string; issues: string[] };

function carry(db: Database, k: Kept, beside: Set<string>, fields: Set<string>): Carried {
  const { name, code } = k;
  if (name.endsWith(".migration.sql"))
    return {
      code,
      tables: "",
      issues: ["pre-0.4.0 store already has a .migration.sql file (which becomes run-once in 0.4.0)"],
    };
  if (!code) return { code, tables: "", issues: [] };
  if (name.endsWith(".css")) return { tables: "", ...carryStyle(code, fields) };
  if (name.endsWith(".js")) return { tables: "", ...carryScript(code, fields) };
  try {
    if (name.endsWith(".step.sql")) return { code, tables: "", issues: retiredReasons(code) };
    return carrySql(db, k, beside);
  } catch (e) {
    return { code, tables: "", issues: [(e as Error).message] };
  }
}

const migrationOf = (name: string) => name.replace(/\.sql$/, ".migration.sql");

/** SQL that makes its tables where there are none, as 0.3.x ran it at every start: what is made at every start stays,
 * and its tables and indexes come out of it, to be a waiting assembly's migration; an approved one's are made. */
function carrySql(db: Database, { name, code, state }: Kept, beside: Set<string>): Carried {
  const issues = retiredReasons(code);
  const rest: string[] = [];
  const tables: string[] = [];
  const missing: string[] = [];
  for (const { head, text } of statements(code)) {
    const made = madeOnce(head);
    const what = notRemade(head);
    if (made) {
      tables.push(text);
      if (!db.query(`select 1 from sqlite_master where type = ? and lower(name) = lower(?)`).get(made.type, made.name))
        missing.push(`${made.type} ${made.name}`);
    } else if (what === undefined) rest.push(text);
    else issues.push(`contains \`${what}\` that cannot be split automatically`);
  }
  if (!tables.length) return { code, tables: "", issues };
  if (state !== "waiting") {
    if (missing.length) issues.push(`declares ${missing.join(", ")} not present in the store`);
    return { code: rest.join("\n\n") || "-- tables already created", tables: tables.join("\n"), issues };
  }
  if (beside.has(migrationOf(name)) || beside.has(name.replace(/\.sql$/, ".step.sql")))
    issues.push(`cannot split tables into ${migrationOf(name)} because a migration of that name already exists`);
  return { code: rest.join("\n\n"), tables: tables.join("\n"), issues };
}

/** The table or index that `create … if not exists` makes; no other statement makes one safely twice. */
function madeOnce(head: string[]) {
  const said = head.filter((word) => word !== "unique");
  return /^create (table|index) if not exists$/.test(said.slice(0, 5).join(" "))
    ? { type: said[1]!, name: unquote(said[5]!) }
    : null;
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

/** What of 0.3.x a file's SQL still names: the library's tables as they were, a link's `label`, `doc_skill`. */
function retiredReasons(code: string) {
  const reasons: string[] = [];
  const said = [...tokens(code)].map(({ kind, value }) =>
    kind === "string" ? "''" : kind === "name" ? value.toLowerCase() : value,
  );
  const tables = [...new Set(said.filter((name) => RETIRED_TABLES.has(name)))].sort();
  if (tables.length) reasons.push(`references retired table(s): ${tables.join(", ")}`);
  const sql = said.join(" ");
  if (/\bcreate view (?:if not exists )?(?:\w+ \. )?link \([^)]*\blabel\b/.test(sql))
    reasons.push("defines retired link (..., label): rewrite to link (token, who, agent)");
  else if (/\b(?:from|join) (?:\w+ \. )?member_links\b/.test(sql) && said.includes("label"))
    reasons.push("reads retired label from member_links: rewrite to link (token, who, agent)");
  if (/\bcreate view (?:if not exists )?(?:\w+ \. )?doc_skill\b/.test(sql))
    reasons.push("defines retired doc_skill: rewrite to doc_instructions");
  return reasons;
}

/** The fields things have: those the library says, and those SQL says as `json_object('field', …)`, outermost. A
 * thing's `key` is no field: its attribute has the name it had. */
function fieldNames(sql: string[]) {
  const fields = new Set(["me", "colour", "present", "yours", "ended"]);
  for (const code of sql) {
    // how many brackets are open; how many are where `json_object` says its arguments (0 outside one), and which it is at
    let depth = 0;
    let inside = 0;
    let argument = 0;
    let before = "";
    try {
      for (const { kind, value } of tokens(code)) {
        if (kind === "mark" && value === "(") {
          depth++;
          if (!inside && before === "json_object") [inside, argument] = [depth, 0];
        } else if (kind === "mark" && value === ")") {
          if (depth === inside) inside = 0;
          depth--;
        } else if (inside && depth === inside) {
          if (kind === "mark" && value === ",") argument++;
          else if (kind === "string" && argument % 2 === 0 && /^(?!key$)[a-z_][\w-]*$/i.test(value)) fields.add(value);
        }
        before = value;
      }
    } catch {
      // a quote or comment never closed is said where the file is carried
    }
  }
  return fields;
}

/** HTML's own attributes, which a style or script may mean by a field's name. */
const NATIVE_HTML_ATTRS = new Set(
  (
    "disabled hidden open checked selected readonly required value name type role title id class style href src alt " +
    "part slot tabindex placeholder for action method key"
  ).split(" "),
);

const attribute = (field: string) => `data-${field.toLowerCase()}`;

/** Code without its comments, whose words are no code; a comment's mark in a string is the string's. */
const uncommentedStyle = (code: string) =>
  code.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\/\*.*?(?:\*\/|$)/gs, (_, string?: string) => string ?? " ");
const uncommentedScript = (code: string) =>
  code.replace(
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\/\*.*?(?:\*\/|$)|\/\/[^\r\n\u2028\u2029]*/gs,
    (_, string?: string) => string ?? " ",
  );

const LIGHTSAIL = "uses retired lightsail name — update to catboat before upgrading";

/** A style carried: a field was an attribute of its own name on its thing, and is `data-<field>` now. A selector that
 * says whose it is, a thing's or its `:host`'s, is written anew; one that doesn't may mean HTML's. */
function carryStyle(code: string, fields: Set<string>) {
  const issues = /\blightsail\b/i.test(uncommentedStyle(code)) ? [LIGHTSAIL] : [];
  let next = code;
  for (const f of fields) {
    next = next.replaceAll(
      new RegExp(`((?:[a-z][a-z0-9]*-[a-z0-9-]*|:host\\()\\s*\\[)${f}(\\s*[\\]~=|^$*])`, "g"),
      `$1${attribute(f)}$2`,
    );
    if (!NATIVE_HTML_ATTRS.has(f.toLowerCase()) && new RegExp(`\\[${f}\\s*[\\]~=|^$*]`).test(uncommentedStyle(next)))
      issues.push(`ambiguous CSS attribute selector [${f}] — update to [${attribute(f)}] before upgrading`);
  }
  return { code: next, issues };
}

/** What a script says that 0.4 doesn't have, and how it says it now. */
const RETIRED_CALLS: [RegExp, string][] = [
  [/\blightsail\b/i, LIGHTSAIL],
  [/\.(?:names|named)\s*\(/, "uses retired Thing.names()/named() — update to setName()/nameOf() before upgrading"],
  [
    /\.edits\s*\((?!\s*\{)/,
    "uses positional Thing.edits() — update to edits({ field, name, read, shown }) before upgrading",
  ],
];

/** Whether a script calls `route(places, home, …)`: it takes one object now, `places` among its names. */
const hasPositionalRoute = (code: string) =>
  [...code.matchAll(/(?<![.\w$]|\bfunction\s+)route\s*\(\s*/g)].some(({ index, 0: call }) => {
    let at = index + call.length;
    if (code[at] !== "{") return true;
    let depth = 0;
    let names = "";
    do {
      if ("{[(".includes(code[at]!)) depth++;
      else if ("}])".includes(code[at]!)) depth--;
      else if (depth === 1) names += code[at];
    } while (depth && ++at < code.length);
    return !/\bplaces\s*(?:[:,]|$)/.test(names);
  });

/** `typed`, which 0.4 doesn't have, as a script carried has one of its own. */
const typedShim = (local: string) =>
  `\nfunction ${local}(field, write) {\n` +
  `  field.addEventListener("keydown", (e) => {\n` +
  `    if (e.key !== "Enter" || e.isComposing) return;\n` +
  `    const words = field.value.trim();\n` +
  `    if (words) void _catboat_sent(write(words), field);\n` +
  `  });\n` +
  `}\n`;

/** A script carried: a field its thing reads of itself is read as `data-<field>`, and `typed` and the global `catboat`
 * are given it. What it reads of another element may be HTML's, and is said, not written anew. */
function carryScript(code: string, fields: Set<string>) {
  const said = uncommentedScript(code);
  const issues = RETIRED_CALLS.filter(([call]) => call.test(said)).map(([, why]) => why);
  if (hasPositionalRoute(said))
    issues.push("uses positional route() — update to route({ places, home, beside, opened }) before upgrading");
  for (const f of fields) {
    if (new RegExp(`\\b(?:querySelector(?:All)?|closest|matches)\\s*\\([^)]*\\[${f}\\s*[\\]~=|^$*]`).test(said))
      issues.push(`reads field [${f}] in DOM selector — update to [${attribute(f)}] before upgrading`);
    if (
      !NATIVE_HTML_ATTRS.has(f.toLowerCase()) &&
      new RegExp(`(?<!\\bthis)\\.(?:getAttribute|hasAttribute)\\(\\s*(["'])${f}\\1\\s*\\)`).test(said)
    )
      issues.push(`reads field "${f}" on non-this element — update to "${attribute(f)}" before upgrading`);
  }
  if (issues.length) return { code, issues };

  const typed = new Set<string>();
  let next = code.replace(
    /^[ \t]*import\s*\{([^}]*)\}\s*from\s*["']catboat\/thing["'];?[ \t]*\n?/gm,
    (all, list: string) => {
      if (!/\btyped\b/.test(list)) return all;
      const kept = list.split(",").filter((name) => {
        const as = /^\s*typed(?:\s+as\s+(\w+))?\s*$/.exec(name);
        if (as) typed.add(as[1] ?? "typed");
        return !as && name.trim();
      });
      return kept.length ? `import { ${kept.map((name) => name.trim()).join(", ")} } from "catboat/thing";\n` : "";
    },
  );
  const first: string[] = [];
  if (typed.size) {
    first.push(`import { sent as _catboat_sent } from "catboat/thing";`);
    next = [next.trimEnd(), ...[...typed].map(typedShim)].join("\n");
  }
  const itsOwn =
    /\b(?:const|let|var|function|class)\s+catboat\b|\bimport\s+(?:catboat\b|\*\s+as\s+catboat\b|\{[^}]*\bas\s+catboat\b)/;
  if (!itsOwn.test(said) && /\bcatboat\b/.test(said.replace(/["']catboat\/[^"']*["']/g, "")))
    first.push(
      `import * as _ct from "catboat/thing";`,
      `import * as _cr from "catboat/route";`,
      `import * as _cs from "catboat/said";`,
      `import * as _cq from "catboat/qr";`,
      `const catboat = { ..._ct, ..._cr, ..._cs, ..._cq };`,
    );
  for (const f of fields)
    next = next.replaceAll(
      new RegExp(`(\\bthis\\.(?:getAttribute|hasAttribute)\\(\\s*)(["'])${f}\\2(\\s*\\))`, "g"),
      `$1$2${attribute(f)}$2$3`,
    );
  next = [...first, next].join("\n");
  try {
    if (next !== code) jsValidator.transformSync(next);
  } catch (e) {
    return { code, issues: [`carried module failed syntax validation: ${(e as Error).message}`] };
  }
  return { code: next, issues };
}
