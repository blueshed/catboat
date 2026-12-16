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
