// The page's words, two ways. A refusal (a doc's `no`) is said on its one line, `#no`, or, while a dialog is
// open over that, on the dialog's own (its `role="alert"`); it is done with once something is written, or the dialog
// closes. A notice (a thing's `said`) is said at the page's top, `#said`, for as long as its look's
// animation runs, and then it goes. A page imports it to have them; `say` and `notice` say something itself.

/** Where the page's words are said, and read out as they are: its own element, if it has one, or one made at its end. */
function place(id: string, tag: "p" | "div") {
  const own = document.getElementById(id);
  if (own) return own;
  const made = document.body.appendChild(document.createElement(tag));
  made.id = id;
  made.setAttribute("role", "status");
  return made;
}

/** Say a refusal, on the line of the dialog that is open or on the page's; "" is done with what was said. */
export function say(words: string) {
  if (words) (document.querySelector('dialog[open] [role="alert"]') ?? place("no", "p")).textContent = words;
  else for (const line of document.querySelectorAll('#no, dialog [role="alert"]')) line.textContent = "";
}

// there before they say anything, so what they say is heard, and the page's look has a line to say "Not connected" on
place("no", "p");
place("said", "div");

/** Say a notice: there while its animation runs, and gone when it ends; a new one takes its place. "" says
 * nothing. A page with no animation for it (no `catboat/page.css`) has it there as long, and then gone. */
export function notice(words: string) {
  if (!words) return;
  const p = document.createElement("p");
  p.textContent = words;
  p.addEventListener("animationend", () => p.remove());
  place("said", "div").replaceChildren(p);
  if (["", "none"].includes(getComputedStyle(p).animationName)) setTimeout(() => p.remove(), 6000);
}

addEventListener("no", (e) => say((e as CustomEvent<string>).detail));
addEventListener("said", (e) => notice((e as CustomEvent<string>).detail));
// a refusal is done with once something is written, by a thing or by the page (each doc says so), or a dialog closes
addEventListener("wrote", () => say(""));
addEventListener("close", () => say(""), { capture: true });
