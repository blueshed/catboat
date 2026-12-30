// Brings the assemblies of a 0.3.x store to 0.4: its tables, whose names and columns changed, and the files that its assemblies
// hold, which were written for an older catboat. It is apart from what every start runs, so that it can be deleted once no
// 0.3.x store is left.
//
// Each file is rewritten if that is safe (`carrySql`, `carryStyle`, `carryScript`), and otherwise is kept as it was, with the reason:
//
//   in an assembly that waits   the assembly fails, and says why, until it is written again
//   live                        every live file is moved into one assembly that waits and says why. The app then starts with
//                               all its rows, and a blank page
//   replaced since              nothing, as it is only history
import type { Database } from "bun:sqlite";

import { dropViews, has, record } from "../sqlite/migrations.ts";
import { notRemade, statements, tokens, unquote } from "../sqlite/sql.ts";
import { scriptReader } from "../trials/check-files.ts";

/** A file that an assembly of 0.3.x holds: a live one, one in an assembly that waits, or one replaced since. */
type OldFile = { assembly: number; name: string; code: string; state: "live" | "waiting" | "historical" };

const readFiles = (db: Database, assemblyTable: "assembly" | "catboat_assembly") =>
  db
    .query<OldFile, []>(
      `select c.assembly, c.name, c.code,
         case when l.name is not null then 'live' when a.approved is null then 'waiting' else 'historical' end state
       from ${assemblyTable}_code c join ${assemblyTable} a on a.id = c.assembly
       left join ${assemblyTable}_live l on l.assembly = c.assembly and l.name = c.name
       order by c.assembly, c.name`,
    )
    .all();

const describe = ({ assembly, state, name }: OldFile) => `assembly ${assembly} (${state}) ${name}`;

/** Refuse a store that 0.4 can't bring forward, before anything in it is changed: one that 0.3.16 hasn't been started on; or
 * one with a file named `.html` or `.md`, or with two files that would come to have one name. */
export function preflightRetainedUpgrade(db: Database) {
  if (!has(db, "assembly_live")) return;
  if (!has(db, "assembly", "places"))
    throw new Error("This store is from before 0.3.16: start it on 0.3.16 first, then on this version");
  const files = readFiles(db, "assembly");
  const issues = files
    .filter(({ name }) => /\.(html|md)$/.test(name))
    .map(
      (file) =>
        `${describe(file)}: pre-0.2.0 .html/.md leftover is no longer supported in 0.4.0 — remove it before upgrading`,
    );
  const byPlace = Map.groupBy(
    files.filter(({ state }) => state !== "historical"),
    ({ state, assembly }) => (state === "live" ? "live code" : `assembly ${assembly}`),
  );
  for (const [place, together] of byPlace) {
    const names = together.map(({ name }) => name);
    if (names.includes("skill.sql") && names.includes("instructions.sql"))
      issues.push(`${place}: collides on rename skill.sql -> instructions.sql`);
  }
  if (issues.length) throw new Error(`Cannot upgrade retained assembly code:\n- ${issues.join("\n- ")}`);
}

/** Bring the tables and the files to 0.4, as is said at the top. */
export function upgradeRetained(db: Database) {
  if (has(db, "catboat_assembly", "draft")) return;
  const files = readFiles(db, "catboat_assembly");
  const live = files.filter(({ state }) => state === "live");
  const carried = carryAll(db, files, live);

  renameColumns(db);
  const liveIssues = issuesOf(live, carried);
  if (liveIssues.length) setLiveAside(db, live, carried, liveIssues);
  for (const [file, result] of carried) {
    const isSetAside = result.issues.length > 0 || (file.state === "live" && liveIssues.length > 0);
    if (!isSetAside && result.code !== file.code) keepCarried(db, file, result, live);
  }
  const waiting = files.filter(({ state }) => state === "waiting");
  for (const [assembly, itsFiles] of Map.groupBy(waiting, (file) => file.assembly))
    renewDraft(db, assembly, itsFiles, carried);
  renameFiles(db);
}

function carryAll(db: Database, files: OldFile[], live: OldFile[]) {
  const sqlOf = (some: OldFile[]) => some.filter(({ name }) => name.endsWith(".sql")).map(({ code }) => code);
  const carried = new Map<OldFile, Carried>();
  for (const together of Map.groupBy(files, ({ assembly }) => assembly).values()) {
    // the fields a script or a style may name are those in the live SQL, or in its own assembly's
    const fields = fieldNames([...sqlOf(live), ...sqlOf(together)]);
    const names = new Set(together.map(({ name }) => name));
    for (const file of together) carried.set(file, carryFile(db, file, names, fields));
  }
  return carried;
}

function carryFile(db: Database, file: OldFile, beside: Set<string>, fields: Set<string>): Carried {
  const { name, code } = file;
  if (name.endsWith(".migration.sql"))
    return {
      code,
      tables: "",
      issues: ["pre-0.4.0 store already has a .migration.sql file (which becomes run-once in 0.4.0)"],
    };
  if (!code) return { code, tables: "", issues: [] };
  if (name.endsWith(".css")) return { tables: "", ...carryStyle(code, fields) };
  if (name.endsWith(".js")) return { tables: "", ...carryScript(code, fields) };
  return carrySql(db, file, beside);
}

const issuesOf = (files: OldFile[], carried: Map<OldFile, Carried>) =>
  files.flatMap((file) => carried.get(file)!.issues.map((issue) => `${describe(file)}: ${issue}`));

const setAsideWords = (issues: string[]) =>
  `Set aside from 0.3.x upgrade (fix these files for 0.4 before approving):\n- ${issues.join("\n- ")}`;

function renameColumns(db: Database) {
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
}

/** Move the live files into a new assembly, which waits and says what is wrong. */
function setLiveAside(db: Database, live: OldFile[], carried: Map<OldFile, Carried>, liveIssues: string[]) {
  const { lastInsertRowid: assembly } = db.run(
    `insert into catboat_assembly (says, by, tested, fails, against)
     select ?1, (select min(id) from member), ?1, 1, (select coalesce(max(version), 0) from catboat_assembly)`,
    [setAsideWords(liveIssues)],
  );
  for (const file of live) {
    // a step has been run already, and would be run again when this is approved
    if (file.name.endsWith(".step.sql")) continue;
    const { code, issues } = carried.get(file)!;
    db.run(`insert into catboat_assembly_code (assembly, name, code) values (?, ?, ?)`, [
      assembly,
      file.name,
      issues.length ? file.code : code,
    ]);
  }
  db.run(`delete from catboat_assembly_live`);
}

/** Put a file's new code in its place, and the tables taken out of it, if there were any, in a migration beside it. */
function keepCarried(db: Database, { assembly, name, state }: OldFile, { code, tables }: Carried, live: OldFile[]) {
  // an empty file takes away the live one by its name. With no live one, a file left empty has no use
  if (code || live.some((file) => file.name === name))
    db.run(`update catboat_assembly_code set code = ? where assembly = ? and name = ?`, [code, assembly, name]);
  else db.run(`delete from catboat_assembly_code where assembly = ? and name = ?`, [assembly, name]);
  if (!tables) return;
  if (state === "waiting")
    db.run(`insert into catboat_assembly_code (assembly, name, code) values (?, ?, ?)`, [
      assembly,
      migrationNameOf(name),
      tables,
    ]);
  // these tables are in the store already. The record says that this file made them, though it no longer shows it
  else record(db, `assembly ${assembly}: ${name} (tables)`);
}

/** Make an assembly that waits a new draft, if any file of it was changed or couldn't be, for it to be looked at and tried
 * again. */
function renewDraft(db: Database, assembly: number, files: OldFile[], carried: Map<OldFile, Carried>) {
  const issues = issuesOf(files, carried);
  const isChanged = files.some(
    (file) => carried.get(file)!.code !== file.code || /^skill\.sql$|\.step\.sql$/.test(file.name),
  );
  if (!issues.length && !isChanged) return;
  db.run(`delete from catboat_assembly_seen where assembly = ?`, [assembly]);
  db.run(`update catboat_assembly set draft = draft + 1, tested = null, fails = null where id = ?`, [assembly]);
  if (issues.length)
    db.run(
      `update catboat_assembly set says = coalesce(nullif(says, '') || char(10, 10), '') || ?1, tested = ?1, fails = 1
       where id = ?2`,
      [setAsideWords(issues), assembly],
    );
}

/** `*.step.sql` became `*.migration.sql`, and `skill.sql` became `instructions.sql`. An old assembly may hold a file by each
 * name, and then keeps both as they are. */
function renameFiles(db: Database) {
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

/** What becomes of a file: its code, the tables and indexes taken out of it, and why it can't be brought forward, if so. */
type Carried = { code: string; tables: string; issues: string[] };

const migrationNameOf = (name: string) => name.replace(/\.sql$/, ".migration.sql");

/** `beside` is the names of the files in the same assembly. */
function carrySql(db: Database, file: OldFile, beside: Set<string>): Carried {
  const { name, code } = file;
  try {
    if (name.endsWith(".step.sql")) return { code, tables: "", issues: retiredReasons(code) };
    return splitTables(db, file, beside);
  } catch (e) {
    return { code, tables: "", issues: [(e as Error).message] };
  }
}

/** Take the tables and indexes out of a file. In an assembly that waits they become a migration. In an approved one they must be
 * in the store already. */
function splitTables(db: Database, { name, code, state }: OldFile, beside: Set<string>): Carried {
  const issues = retiredReasons(code);
  const rest: string[] = [];
  const tables: string[] = [];
  const missing: string[] = [];
  for (const { head, text } of statements(code)) {
    const made = madeOnce(head);
    const unsafe = notRemade(head);
    if (made) {
      tables.push(text);
      if (!db.query(`select 1 from sqlite_master where type = ? and lower(name) = lower(?)`).get(made.type, made.name))
        missing.push(`${made.type} ${made.name}`);
    } else if (unsafe === undefined) rest.push(text);
    else issues.push(`contains \`${unsafe}\` that cannot be split automatically`);
  }
  if (!tables.length) return { code, tables: "", issues };
  if (state !== "waiting") {
    if (missing.length) issues.push(`declares ${missing.join(", ")} not present in the store`);
    return { code: rest.join("\n\n") || "-- tables already created", tables: tables.join("\n"), issues };
  }
  if (beside.has(migrationNameOf(name)) || beside.has(name.replace(/\.sql$/, ".step.sql")))
    issues.push(`cannot split tables into ${migrationNameOf(name)} because a migration of that name already exists`);
  return { code: rest.join("\n\n"), tables: tables.join("\n"), issues };
}

/** The table or index that a statement makes by `create … if not exists`. */
function madeOnce(head: string[]) {
  const words = head.filter((word) => word !== "unique");
  return /^create (table|index) if not exists$/.test(words.slice(0, 5).join(" "))
    ? { type: words[1]!, name: unquote(words[5]!) }
    : null;
}

/** Catboat's own tables, by the names that 0.4 changed. */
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

/** What a file's SQL names that 0.4 doesn't have: a table by its old name, a link's `label`, or `doc_skill`. */
function retiredReasons(code: string) {
  const reasons: string[] = [];
  const words = [...tokens(code)].map(({ kind, value }) =>
    kind === "string" ? "''" : kind === "name" ? value.toLowerCase() : value,
  );
  const tables = [...new Set(words.filter((name) => RETIRED_TABLES.has(name)))].sort();
  if (tables.length) reasons.push(`references retired table(s): ${tables.join(", ")}`);
  const sql = words.join(" ");
  if (/\bcreate view (?:if not exists )?(?:\w+ \. )?link \([^)]*\blabel\b/.test(sql))
    reasons.push("defines retired link (..., label): rewrite to link (token, who, agent)");
  else if (/\b(?:from|join) (?:\w+ \. )?member_links\b/.test(sql) && words.includes("label"))
    reasons.push("reads retired label from member_links: rewrite to link (token, who, agent)");
  if (/\bcreate view (?:if not exists )?(?:\w+ \. )?doc_skill\b/.test(sql))
    reasons.push("defines retired doc_skill: rewrite to doc_instructions");
  return reasons;
}

/** The fields that things have: those that catboat gives, and those in the SQL, as `json_object('field', …)`. Only the outermost
 * is read, as one inside it is a value. A thing's `key` isn't among them, as its attribute kept its name. */
function fieldNames(sql: string[]) {
  const fields = new Set(["me", "colour", "present", "yours", "ended"]);
  for (const code of sql)
    try {
      addFields(fields, code);
    } catch {
      // a quote or a comment is left open: `carrySql` says so of the file
    }
  return fields;
}

function addFields(fields: Set<string>, code: string) {
  /** How many brackets are open, and how many were as the `json_object` being read opened: 0 outside one. */
  let depth = 0;
  let objectDepth = 0;
  let argument = 0;
  let previous = "";
  for (const { kind, value } of tokens(code)) {
    if (kind === "mark" && value === "(") {
      depth++;
      if (!objectDepth && previous === "json_object") {
        objectDepth = depth;
        argument = 0;
      }
    } else if (kind === "mark" && value === ")") {
      if (depth === objectDepth) objectDepth = 0;
      depth--;
    } else if (objectDepth && depth === objectDepth) {
      const isName = argument % 2 === 0;
      if (kind === "mark" && value === ",") argument++;
      else if (kind === "string" && isName && /^(?!key$)[a-z_][\w-]*$/i.test(value)) fields.add(value);
    }
    previous = value;
  }
}

// A 0.3.x assembly's styles and scripts, brought to 0.4 (`tables.ts`). In 0.3.x a field of a thing was an attribute of its own
// name, and in 0.4 it is `data-<field>`, so what reads one is rewritten. That is done only where it is plain that a field is
// meant, and not one of HTML's own attributes. Where it isn't plain, or where a script calls what 0.4 doesn't have, the file
// is left as it was, and the reasons are answered (`issues`).

type CarriedCode = { code: string; issues: string[] };

/** HTML's own attributes, which a style or a script may mean by a field's name. */
const HTML_ATTRIBUTES = new Set(
  (
    "disabled hidden open checked selected readonly required value name type role title id class style href src alt " +
    "part slot tabindex placeholder for action method key"
  ).split(" "),
);

const isHtmlAttribute = (field: string) => HTML_ATTRIBUTES.has(field.toLowerCase());
const attributeOf = (field: string) => `data-${field.toLowerCase()}`;

/** Code without its comments. A string is kept whole, whatever is in it. */
const uncommentedStyle = (code: string) =>
  code.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\/\*.*?(?:\*\/|$)/gs, (_, string?: string) => string ?? " ");
const uncommentedScript = (code: string) =>
  code.replace(
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\/\*.*?(?:\*\/|$)|\/\/[^\r\n\u2028\u2029]*/gs,
    (_, string?: string) => string ?? " ",
  );

const LIGHTSAIL = "uses retired lightsail name — update to catboat before upgrading";

/** A selector for a field is rewritten where it says whose attribute it is, an element's of the app's or its `:host`'s. */
function carryStyle(code: string, fields: Set<string>): CarriedCode {
  const issues = /\blightsail\b/i.test(uncommentedStyle(code)) ? [LIGHTSAIL] : [];
  let next = code;
  for (const field of fields) {
    next = next.replaceAll(
      new RegExp(`((?:[a-z][a-z0-9]*-[a-z0-9-]*|:host\\()\\s*\\[)${field}(\\s*[\\]~=|^$*])`, "g"),
      `$1${attributeOf(field)}$2`,
    );
    if (!isHtmlAttribute(field) && new RegExp(`\\[${field}\\s*[\\]~=|^$*]`).test(uncommentedStyle(next)))
      issues.push(`ambiguous CSS attribute selector [${field}] — update to [${attributeOf(field)}] before upgrading`);
  }
  return { code: next, issues };
}

/** What a script may call that 0.4 doesn't have, and what to write now. */
const RETIRED_CALLS: [RegExp, string][] = [
  [/\blightsail\b/i, LIGHTSAIL],
  [/\.(?:names|named)\s*\(/, "uses retired Thing.names()/named() — update to setName()/nameOf() before upgrading"],
  [
    /\.edits\s*\((?!\s*\{)/,
    "uses positional Thing.edits() — update to edits({ field, name, read, shown }) before upgrading",
  ],
];

/** Whether a script calls `route(places, home, …)`. It takes one object now, which has `places` among its names. */
const hasPositionalRoute = (code: string) =>
  [...code.matchAll(/(?<![.\w$]|\bfunction\s+)route\s*\(\s*/g)].some(({ index, 0: call }) => {
    const start = index + call.length;
    return code[start] !== "{" || !/\bplaces\s*(?:[:,]|$)/.test(namesIn(code, start));
  });

/** The code of an object's own names, from its `{` at `start`, without what is inside its values' brackets. */
function namesIn(code: string, start: number) {
  let depth = 0;
  let names = "";
  for (let at = start; at < code.length; at++) {
    const char = code[at]!;
    if ("{[(".includes(char)) depth++;
    else if ("}])".includes(char)) depth--;
    else if (depth === 1) names += char;
    if (!depth) break;
  }
  return names;
}

/** What is wrong with a script that can't be rewritten safely. */
function scriptIssues(code: string, fields: Set<string>) {
  const issues = RETIRED_CALLS.filter(([call]) => call.test(code)).map(([, why]) => why);
  if (hasPositionalRoute(code))
    issues.push("uses positional route() — update to route({ places, home, beside, opened }) before upgrading");
  for (const field of fields) {
    if (new RegExp(`\\b(?:querySelector(?:All)?|closest|matches)\\s*\\([^)]*\\[${field}\\s*[\\]~=|^$*]`).test(code))
      issues.push(`reads field [${field}] in DOM selector — update to [${attributeOf(field)}] before upgrading`);
    if (
      !isHtmlAttribute(field) &&
      new RegExp(`(?<!\\bthis)\\.(?:getAttribute|hasAttribute)\\(\\s*(["'])${field}\\1\\s*\\)`).test(code)
    )
      issues.push(`reads field "${field}" on non-this element — update to "${attributeOf(field)}" before upgrading`);
  }
  return issues;
}

/** A field that a script reads of its own element is read as `data-<field>`. `typed`, which 0.4 doesn't have, is written in the
 * script, and the global `catboat` is imported. */
function carryScript(code: string, fields: Set<string>): CarriedCode {
  const withoutComments = uncommentedScript(code);
  const issues = scriptIssues(withoutComments, fields);
  if (issues.length) return { code, issues };

  const typed = withoutTyped(code);
  let body = typed.names.length ? [typed.code.trimEnd(), ...typed.names.map(typedFunction)].join("\n") : typed.code;
  for (const field of fields)
    body = body.replaceAll(
      new RegExp(`(\\bthis\\.(?:getAttribute|hasAttribute)\\(\\s*)(["'])${field}\\2(\\s*\\))`, "g"),
      `$1$2${attributeOf(field)}$2$3`,
    );
  const next = [
    ...(typed.names.length ? [`import { sent as _catboat_sent } from "catboat/thing";`] : []),
    ...(usesGlobalCatboat(withoutComments) ? GLOBAL_CATBOAT : []),
    body,
  ].join("\n");
  try {
    if (next !== code) scriptReader.transformSync(next);
  } catch (e) {
    return { code, issues: [`carried module failed syntax validation: ${(e as Error).message}`] };
  }
  return { code: next, issues };
}

/** Take `typed` out of what a script imports from `catboat/thing`, and answer the names it had there. */
function withoutTyped(code: string) {
  const names = new Set<string>();
  const next = code.replace(
    /^[ \t]*import\s*\{([^}]*)\}\s*from\s*["']catboat\/thing["'];?[ \t]*\n?/gm,
    (all, list: string) => {
      if (!/\btyped\b/.test(list)) return all;
      const kept = list.split(",").filter((name) => {
        const typed = /^\s*typed(?:\s+as\s+(\w+))?\s*$/.exec(name);
        if (typed) names.add(typed[1] ?? "typed");
        return !typed && name.trim();
      });
      return kept.length ? `import { ${kept.map((name) => name.trim()).join(", ")} } from "catboat/thing";\n` : "";
    },
  );
  return { code: next, names: [...names] };
}

/** `typed`, as 0.3.x had it: Enter in a field writes what is there. */
const typedFunction = (name: string) =>
  `\nfunction ${name}(field, write) {\n` +
  `  field.addEventListener("keydown", (e) => {\n` +
  `    if (e.key !== "Enter" || e.isComposing) return;\n` +
  `    const words = field.value.trim();\n` +
  `    if (words) void _catboat_sent(write(words), field);\n` +
  `  });\n` +
  `}\n`;

/** The global `catboat` of 0.3.x, made of what replaced it. */
const GLOBAL_CATBOAT = [
  `import * as _ct from "catboat/thing";`,
  `import * as _cr from "catboat/route";`,
  `import * as _cs from "catboat/said";`,
  `import * as _cq from "catboat/qr";`,
  `const catboat = { ..._ct, ..._cr, ..._cs, ..._cq };`,
];

/** Whether a script uses the global `catboat`, and has nothing of its own by that name. */
function usesGlobalCatboat(code: string) {
  const hasOwn =
    /\b(?:const|let|var|function|class)\s+catboat\b|\bimport\s+(?:catboat\b|\*\s+as\s+catboat\b|\{[^}]*\bas\s+catboat\b)/;
  return !hasOwn.test(code) && /\bcatboat\b/.test(code.replace(/["']catboat\/[^"']*["']/g, ""));
}
