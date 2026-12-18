// SQL read as SQLite reads it, as far as catboat needs: past its quoted words and its comments, and how each statement
// begins.

/** Where a quoted word or a comment that begins at `i` ends; `i` itself, where neither does. */
export function past(sql: string, i: number) {
  const to = (end: string, from: number) => {
    const at = sql.indexOf(end, from);
    return at < 0 ? sql.length : at + end.length;
  };
  const c = sql[i]!;
  if (c === "[") return to("]", i + 1);
  if (c === "'" || c === '"' || c === "`") {
    let end = to(c, i + 1);
    // a quote said twice is one quote inside, and the words go on
    while (sql[end] === c) end = to(c, end + 1);
    return end;
  }
  if (sql.startsWith("--", i)) return to("\n", i);
  // the star that opens a comment doesn't close it
  if (sql.startsWith("/*", i)) return to("*/", i + 2);
  return i;
}

/** The word each statement begins with, as a trigger's own do inside it; the `end` that closes a trigger begins
 * none. A comment left open is refused: SQLite reads it to the end, and what is put after it would be read as one. */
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
      if (sql.startsWith("/*", i) && sql.indexOf("*/", i + 2) < 0)
        throw new Error("a comment `/*` is never closed by `*/`");
      // a comment is between words; a quoted word is one
      if (c !== "-" && c !== "/") fresh = false;
      i = end;
    } else if (c === ";") (i++, (fresh = true));
    else if (/\s/.test(c)) i++;
    else {
      const word = /^[A-Za-z_]+/.exec(sql.slice(i, i + 32))?.[0] ?? c;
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

/** Internal marker for composed SQL callbacks that include retained pre-0.4.0 assembly SQL
 * (removed in stage 6 once retained assembly SQL is migrated and validated by `remade()`). */
export const retained = new WeakSet<Function>();

/** Whether a top-level statement's opening words remake a persistent view or trigger (the only SQL run at every start).
 * Temp views and triggers are refused because `dropViews()` only drops persistent objects in `main`. */
function remadeHead(head: string[]) {
  return (head[0] === "create" || head[0] === "drop") && (head[1] === "view" || head[1] === "trigger");
}

/** A short label for a disallowed top-level statement's opening words. */
function statementKind(head: string[]) {
  if (head[0] === "create" || head[0] === "drop" || head[0] === "alter") {
    const mod = head[1] === "temp" || head[1] === "temporary" || head[1] === "unique" || head[1] === "virtual";
    return head
      .slice(0, mod ? 3 : 2)
      .filter(Boolean)
      .join(" ");
  }
  return head[0] || "that statement";
}

/** Validate SQL run at every start: classifies top-level statement openings so only persistent `create`/`drop` of
 * views and triggers is allowed (leaving full syntax validation to SQLite inside `remake()`'s transaction).
 * Statements inside a `create trigger ... begin ... end` body are skipped properly (including `case ... end`
 * expressions). Refuses unclosed `/*` comments and returns `sql` unchanged when valid. */
export function remade(sql: string, label?: string) {
  let fresh = true;
  let hasToken = false;
  let trigger: "none" | "head" | "body" = "none";
  let head: string[] = [];
  const check = () => {
    if (!hasToken) return;
    if (!remadeHead(head)) {
      const prefix = label ? `${label}: ` : "";
      throw new Error(
        `${prefix}only views and triggers run at every start, not \`${statementKind(head)}\`: put tables, indexes and seeds in a run-once migration`,
      );
    }
    head = [];
    hasToken = false;
  };
  for (let i = 0; i < sql.length;) {
    const end = past(sql, i);
    const c = sql[i]!;
    if (end > i) {
      if (sql.startsWith("/*", i) && sql.indexOf("*/", i + 2) < 0)
        throw new Error("a comment `/*` is never closed by `*/`");
      if (c !== "-" && c !== "/") {
        hasToken = true;
        if (trigger === "none" && head.length < 3) head.push("");
        fresh = false;
      }
      i = end;
    } else if (c === ";") {
      if (trigger !== "body") {
        trigger = "none";
        check();
      }
      fresh = true;
      i++;
    } else if (/\s/.test(c)) {
      i++;
    } else {
      const word = /^[A-Za-z_]+/.exec(sql.slice(i, i + 32))?.[0] ?? c;
      const w = word.toLowerCase();
      hasToken = true;
      if (trigger === "body") {
        if (fresh && w === "end") trigger = "none";
      } else if (trigger === "head") {
        if (w === "begin") trigger = "body";
      } else {
        if (head.length < 3) head.push(w);
        if (head[0] === "create" && head[1] === "trigger") trigger = "head";
      }
      fresh = false;
      i += word.length;
    }
  }
  check();
  return sql;
}
