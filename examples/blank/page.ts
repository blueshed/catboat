// The page: nothing of its own but a way in. What it is made of, how it looks and what it runs are views, kept
// in the store and drawn as they are told (`a-view`); the changes to them wait behind a button at the top, to be
// tried and approved (`a-draft`); who's in is an avatar beside it (`the-members`), until a view places its own;
// and a refusal is said, until a view written here says it its own way.
import "lightsail/doc";
import "lightsail/a-view";
import "lightsail/a-draft";
// who's in, and the rows a view's page has of them, as lists' are
import "lightsail/the-members";

const $ = (id: string) => document.getElementById(id)!;
addEventListener("no", (e) => ($("no").textContent = (e as CustomEvent).detail));
addEventListener("wrote", () => ($("no").textContent = ""));

// the button says how many drafts wait; with none, it isn't there
const count = () => {
  const n = $("drafts").querySelectorAll(":scope > a-draft").length;
  $("drafts-btn").textContent = n === 1 ? "1 draft" : `${n} drafts`;
  $("drafts-btn").hidden = n === 0;
  if (n === 0 && $("drafts-panel").matches(":popover-open")) $("drafts-panel").hidePopover();
};
new MutationObserver(count).observe($("drafts"), { childList: true });
count();
