// What an agent is told of an app is one file for the whole of it, `instructions.sql`: a view with a branch for each
// assembly's words. An assembly puts its own beside those there, and every other branch stays as it was written, its
// `where` with it: what is told to some is never told to everyone.

import { columns, statements, type Token, tokens } from "../../src/sql.ts";

const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;

/** SQL without the comments and spaces around it: those inside it stay. */
function bare(sql: string) {
  const pieces = [...tokens(sql)];
  return sql.slice(pieces[0]?.from ?? 0, pieces.at(-1)?.to ?? 0);
}

/** Words told to whoever asks, as `mergeInstructions` writes them. */
const TO_EVERYONE =
  /^select\s+(?:[a-z_]\w*\.)?who\s*,\s*'instructions'\s*,\s*'a-word'\s*,\s*'(?:[^']|'')*'\s*,\s*(?:json_object|jsonb_build_object)\s*\(\s*'text'\s*,\s*'(?:[^']|'')*'\s*\)\s+from\s+asks(?:\s+(?:as\s+)?[a-z_]\w*)?$/i;

/** Whether a branch says `name` as its thing's key: its fourth column, however that is written (`('chat')`,
 * `cast('chat' as text)`, `"chat" as key`), but where the name is only part of a longer one (`'chat' || '-private'`). */
const says = (branch: string, name: string) =>
  [...columns(branch, 3)].some(
    (key) => key.some((t) => t.kind !== "word" && t.value === name) && !key.some((t) => t.value === "|"),
  );

/** The `select`s an `instructions` view joins by `union all`, each word for word, its `where` with it. SQL that is anything
 * but that view is refused. */
function branches(sql: string) {
  const byHand = "merge it by hand so restricted branches stay intact";
  const [view, another] = statements(sql);
  if (!view) return [];
  if (another) throw new Error(`instructions.sql contains multiple statements — ${byHand}`);
  const body = /^create\s+view\s+doc_instructions\s*\([^)]*\)\s+as\s+([\s\S]+?);?$/i.exec(bare(view.text))?.[1];
  if (!body)
    throw new Error(
      `instructions.sql is not a single \`create view doc_instructions (...) as ...\` statement — ${byHand}`,
    );
  const found: string[] = [];
  let depth = 0;
  let from = 0;
  let before: Token | undefined;
  for (const t of tokens(body)) {
    if (t.kind === "mark") depth += t.value === "(" ? 1 : t.value === ")" ? -1 : 0;
    if (depth === 0 && t.kind === "word" && t.value === "all" && before?.kind === "word" && before.value === "union") {
      found.push(body.slice(from, before.from).trim());
      from = t.to;
    }
    before = t;
  }
  found.push(body.slice(from).trim());
  if (found.some((branch) => !/^select\b/i.test(bare(branch))))
    throw new Error("instructions.sql contains an unsupported branch — merge it by hand");
  return found;
}

/** An `instructions.sql` with `text` told as `name`, in place of what it told everyone as that name, and after the
 * rest. Where it says that name in a way of its own (to some, say) it is refused: who reads it would change. `object`
 * is what makes a thing's fields in the database's SQL: PostgreSQL's is `jsonb_build_object`. */
export function mergeInstructions(existing: string, name: string, text: string, object = "json_object") {
  const kept = branches(existing).filter((branch) => {
    if (!says(branch, name)) return true;
    if (TO_EVERYONE.test(bare(branch))) return false;
    throw new Error(
      `instructions.sql has a custom or restricted branch for ${name} — merge it by hand so its audience stays intact`,
    );
  });
  const added = `select a.who, 'instructions', 'a-word', ${quote(name)}, ${object}('text', ${quote(text)}) from asks a`;
  return [
    "-- instructions: what an agent at the door is told of the app, after the door's own words: each assembly's, in order",
    "create view doc_instructions (who, doc, kind, key, fields) as",
    [...kept, added].join("\nunion all\n") + ";",
  ].join("\n");
}
