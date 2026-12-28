// What the page tells the person using it, in two ways. A refusal (a `no` event) is said on the page's one line, `#no`, or on the
// `role="alert"` of the dialog that is open over it, until something is written or the dialog closes. A notice (a `said` event)
// is said at the top of the page, `#said`, for as long as its animation runs. A page only has to import this.

/** The page's own element with this id, or one made at its end. A screen reader reads out what is put in it. */
function place(id: string, tag: "p" | "div") {
  const own = document.getElementById(id);
  if (own) return own;
  const made = document.body.appendChild(document.createElement(tag));
  made.id = id;
  made.setAttribute("role", "status");
  return made;
}

/** Say a refusal. "" takes away the one there. */
export function say(words: string) {
  if (words) (document.querySelector('dialog[open] [role="alert"]') ?? place("no", "p")).textContent = words;
  else for (const line of document.querySelectorAll('#no, dialog [role="alert"]')) line.textContent = "";
}

// a screen reader hears only what changes in an element that was there already; and `page.css` says "Not connected" on `#no`
place("no", "p");
place("said", "div");

/** Say a notice, in place of any other. It goes when its animation ends, or, on a page with none for it, after six seconds. */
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
addEventListener("wrote", () => say(""));
addEventListener("close", () => say(""), { capture: true });
