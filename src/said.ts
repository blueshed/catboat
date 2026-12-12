// The page's one line of words, `<p id="no">`: a refusal (a doc's `no`), or a notice (a thing's `said`, marked
// `ok`), done with once something is written. A page imports it to have it; `say` says something there itself.

/** Say words on the page's line: a refusal, or (ok) a notice; "" says nothing. */
export function say(words: string, ok = false) {
  const line = document.getElementById("no");
  if (!line) return;
  line.textContent = words;
  line.toggleAttribute("ok", ok);
}
addEventListener("no", (e) => say((e as CustomEvent).detail));
addEventListener("said", (e) => say((e as CustomEvent).detail, true));
// what it said before is done with once something is written: by a thing, or by who's in
addEventListener("write", () => say(""));
addEventListener("wrote", () => say(""));
