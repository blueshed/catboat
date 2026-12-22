// SQL read as SQLite reads it, as far as catboat needs: past its quoted words and its comments, how each statement
// begins, and top-level statement boundaries (skipping trigger bodies).

/** Decode a quoted SQLite identifier (`"x"`, `` `x` ``, `[x]`) to its unquoted text, or return an unquoted word as is. */
export function unquote(token: string) {
  const c = token[0];
  if (c === "[") return token.slice(1, -1);
  if (c === '"' || c === "`") return token.slice(1, -1).replaceAll(c + c, c);
  return token;
}

/** SQL with its comments taken out, and its quoted words kept as they are: so a `'--'` in a string hides nothing after
 * it. One whose quote or comment is never closed is given as it is. */
export function uncommented(sql: string) {
  let out = "";
  try {
    for (let i = 0; i < sql.length;) {
      const to = past(sql, i);
      if (to === i) out += sql[i++];
      else [out, i] = [out + (sql.startsWith("--", i) || sql.startsWith("/*", i) ? " " : sql.slice(i, to)), to];
    }
  } catch {
    return sql;
  }
  return out;
}

/** Where a quoted word or a comment that begins at `i` ends; `i` itself, where neither does. Unclosed quotes,
 * bracketed identifiers, and `/*` comments are refused so one file cannot consume the next (review 054, finding 6). */
export function past(sql: string, i: number) {
  const c = sql[i]!;
  if (c === "[") {
    const at = sql.indexOf("]", i + 1);
    if (at < 0) throw new Error("an identifier `[` is never closed by `]`");
    return at + 1;
  }
  if (c === "'" || c === '"' || c === "`") {
    let pos = i + 1;
    for (;;) {
      const at = sql.indexOf(c, pos);
      if (at < 0) throw new Error(`a quoted token \`${c}\` is never closed`);
      // a quote said twice is one quote inside, and the words go on
      if (sql[at + 1] === c) pos = at + 2;
      else return at + 1;
    }
  }
  if (sql.startsWith("--", i)) {
    const at = sql.indexOf("\n", i + 2);
    return at < 0 ? sql.length : at + 1;
  }
  // the star that opens a comment doesn't close it
  if (sql.startsWith("/*", i)) {
    const at = sql.indexOf("*/", i + 2);
    if (at < 0) throw new Error("a comment `/*` is never closed by `*/`");
    return at + 2;
  }
  return i;
}

/** A word or a name as SQLite reads one: it may hold a dollar sign, not begin with it. */
const NAME = /[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*/y;

/** The word each statement begins with, as a trigger's own do inside it; the `end` that closes a trigger begins
 * none. Comments and quotes left open are refused: SQLite reads them to the end, and what is put after them would be
 * read as part of them. So is a parameter, as nothing gives this SQL one: in the brackets of one (`$a(')`) SQLite reads a
 * quote as a letter, and what follows, read here as a string, is a statement there. */
export function begins(sql: string) {
  const words: string[] = [];
  let fresh = true;
  // the first words of this statement, and whether it makes a trigger, whose body holds no `end` but its own
  let said = "";
  let trigger = false;
  for (let i = 0; i < sql.length;) {
    const end = past(sql, i);
    const c = sql[i]!;
    if (end > i) {
      // a comment is between words; a quoted word is one
      if (c !== "-" && c !== "/") fresh = false;
      i = end;
    } else if (c === ";") {
      i++;
      fresh = true;
    } else if (/\s/.test(c)) i++;
    else if ("$@:#".includes(c))
      throw new Error(`an assembly doesn't say \`${c}\` outside quotes: nothing gives its SQL a parameter`);
    else {
      NAME.lastIndex = i;
      const word = NAME.exec(sql)?.[0] ?? c;
      const w = word.toLowerCase();
      if (fresh) said = w;
      else if (said.length < 24) said += ` ${w}`;
      if (fresh && trigger && w === "end") trigger = false;
      else if (fresh) words.push(w);
      else if (/^create (temp |temporary )?trigger$/.test(said)) trigger = true;
      fresh = false;
      i += word.length;
    }
  }
  return words;
}

/** A top-level SQL statement, with its first up to eight tokens (raw quoted identifiers kept as-is, single-quoted
 * strings as `""`, unquoted words lowercased) and its source slice. */
export type Statement = { head: string[]; text: string };

/** Split SQL into top-level statements, skipping `create trigger ... begin ... end` bodies (including `case ... end`
 * expressions inside them) and refusing unclosed quotes, brackets, or `/*` comments. */
export function statements(sql: string): Statement[] {
  const out: Statement[] = [];
  let fresh = true;
  let hasToken = false;
  let trigger: "none" | "head" | "body" = "none";
  let head: string[] = [];
  let start = 0;
  const flush = (end: number) => {
    if (hasToken) out.push({ head, text: sql.slice(start, end).trim() });
    head = [];
    hasToken = false;
    start = end;
  };
  for (let i = 0; i < sql.length;) {
    const end = past(sql, i);
    const c = sql[i]!;
    if (end > i) {
      if (c !== "-" && c !== "/") {
        hasToken = true;
        if (trigger !== "body" && head.length < 8) head.push(c === "'" ? "" : sql.slice(i, end));
        fresh = false;
      }
      i = end;
    } else if (c === ";") {
      i++;
      if (trigger !== "body") {
        trigger = "none";
        flush(i);
      }
      fresh = true;
    } else if (/\s/.test(c)) {
      i++;
    } else {
      const word = /^[A-Za-z_]+/.exec(sql.slice(i, i + 32))?.[0] ?? c;
      const w = word.toLowerCase();
      hasToken = true;
      if (trigger === "body") {
        if (fresh && w === "end") trigger = "none";
      } else {
        if (head.length < 8) head.push(w);
        if (trigger === "head") {
          if (w === "begin") trigger = "body";
        } else if (/^create( temp| temporary)? trigger$/.test(head.join(" "))) {
          trigger = "head";
        }
      }
      fresh = false;
      i += word.length;
    }
  }
  flush(sql.length);
  return out;
}

/** Extract a non-`main` schema qualifier on a `create`/`drop` view or trigger header (e.g. `temp.v`, `"temp".v`), or
 * `null` when targeting `main` (explicitly or implicitly). */
function foreignSchema(head: string[]) {
  const idx =
    head[0] === "create" && head[2] === "if" && head[3] === "not" && head[4] === "exists"
      ? 5
      : head[0] === "drop" && head[2] === "if" && head[3] === "exists"
        ? 4
        : 2;
  if (head[idx + 1] !== ".") return null;
  const schema = unquote(head[idx]!).toLowerCase();
  return schema === "main" ? null : schema;
}

/** Whether a top-level statement's opening words remake a persistent view or trigger in `main` (the only SQL run at
 * every start). Temp views and triggers (including `temp.<name>` schema qualifiers) are refused because `dropViews()`
 * only drops persistent objects in `main` (review 054, finding 8). */
export function remadeHead(head: string[]) {
  return (
    (head[0] === "create" || head[0] === "drop") &&
    (head[1] === "view" || head[1] === "trigger") &&
    foreignSchema(head) === null
  );
}

/** A short label for a disallowed top-level statement's opening words. */
export function statementKind(head: string[]) {
  if (head[0] === "create" || head[0] === "drop" || head[0] === "alter") {
    const schema = head[1] === "view" || head[1] === "trigger" ? foreignSchema(head) : null;
    if (schema !== null) return `${head[0]} ${head[1]} ${schema}.…`;
    const mod = head[1] === "temp" || head[1] === "temporary" || head[1] === "unique" || head[1] === "virtual";
    return head
      .slice(0, mod ? 3 : 2)
      .filter(Boolean)
      .join(" ");
  }
  return head[0] || "that statement";
}

/** Validate SQL run at every start: classifies top-level statement openings so only persistent `create`/`drop` of
 * views and triggers in `main` is allowed (leaving full syntax validation to SQLite inside `remake()`'s transaction).
 * Statements inside a `create trigger ... begin ... end` body are skipped properly (including `case ... end`
 * expressions). Refuses unclosed comments/quotes and returns `sql` unchanged when valid. */
export function remade(sql: string, label?: string) {
  for (const { head } of statements(sql)) {
    if (!remadeHead(head)) {
      const prefix = label ? `${label}: ` : "";
      throw new Error(
        `${prefix}only views and triggers run at every start, not \`${statementKind(head)}\`: put tables, indexes and seeds in a run-once migration`,
      );
    }
  }
  return sql;
}
