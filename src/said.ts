// The page's words, two ways. A refusal (a doc's `no`) is said on its one line, `<p id="no">`, done with once
// something is written. A notice (a thing's `said`) is said at the page's top, `#said`, for as long as its look's
// animation runs, and then it goes. A page imports it to have them; `say` and `notice` say something itself.

/** Say words on the page's line, a refusal; "" says nothing. Creates `#no` if absent (todo 276). */
export function say(words: string) {
  let line = document.getElementById("no");
  if (!line && words) {
    line = document.body.appendChild(document.createElement("p"));
    line.id = "no";
    line.setAttribute("role", "status");
  }
  if (line) line.textContent = words;
}

/** Where a notice is said: made once, and there before it says anything, so what it says is heard. */
function notices() {
  let at = document.getElementById("said");
  if (!at) {
    at = document.body.appendChild(document.createElement("div"));
    at.id = "said";
    at.setAttribute("role", "status");
  }
  return at;
}
notices();

/** Say a notice: there while its animation runs, and gone when it ends; a new one takes its place. "" says
 * nothing. A page with no animation for it (no `catboat/page.css`) has it there as long, and then gone. */
export function notice(words: string) {
  if (!words) return;
  const p = document.createElement("p");
  p.textContent = words;
  p.addEventListener("animationend", () => p.remove());
  notices().replaceChildren(p);
  if (["", "none"].includes(getComputedStyle(p).animationName)) setTimeout(() => p.remove(), 6000);
}

addEventListener("no", (e) => say((e as CustomEvent<string>).detail));
addEventListener("said", (e) => notice((e as CustomEvent<string>).detail));
// a refusal is done with once something is written, by a thing or by the page: each doc says so
addEventListener("wrote", () => say(""));
