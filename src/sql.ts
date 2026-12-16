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

/** The word each statement begins with, as a trigger's own do inside it. */
export function begins(sql: string) {
  const words: string[] = [];
  let fresh = true;
  for (let i = 0; i < sql.length;) {
    const end = past(sql, i);
    const c = sql[i]!;
    if (end > i) {
      // a comment is between words; a quoted word is one
      if (c !== "-" && c !== "/") fresh = false;
      i = end;
    } else if (c === ";") (i++, (fresh = true));
    else if (/\s/.test(c)) i++;
    else {
      const word = /^[A-Za-z_]+/.exec(sql.slice(i, i + 32))?.[0] ?? c;
      if (fresh) words.push(word.toLowerCase());
      fresh = false;
      i += word.length;
    }
  }
  return words;
}
