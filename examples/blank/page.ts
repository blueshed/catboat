// The page: nothing of its own but a way in. Its web components and styles are the code that is everyone's, kept
// in the store and drawn as they are told (`catboat/code`); the assemblies waiting wait behind a button at the
// top, to be tried and approved (`an-assembly`); who's in is an avatar beside it (`the-members`), until the app
// places its own; a refusal is said, and a notice (the last assembly approved), until the app says them its own way;
// and until anything is approved, the way in for an agent.
import "catboat/doc";
import { notice, say } from "catboat/said";
import "catboat/code";
import "catboat/an-assembly";
import "catboat/a-write";
// who's in, and the rows an app's page has of them, as lists' are
import "catboat/the-members";

const $ = (id: string) => document.getElementById(id)!;

// the button says how many assemblies wait; with none, it isn't there
const count = () => {
  const n = $("assemblies").querySelectorAll(":scope > an-assembly").length;
  $("assemblies-btn").textContent = n === 1 ? "1 assembly" : `${n} assemblies`;
  $("assemblies-btn").hidden = n === 0;
  if (n === 0 && $("assemblies-panel").matches(":popover-open")) $("assemblies-panel").hidePopover();
};
new MutationObserver(count).observe($("assemblies"), { childList: true });
count();

// the trail button appears once there is a write to show (hidden for non-auditors and guests)
const trail = () => {
  $("trail-btn").hidden = $("trail").querySelector(":scope > a-write") === null;
};
new MutationObserver(trail).observe($("trail"), { childList: true });
trail();

// with nothing approved yet, whoever made a link for an agent is shown how to give it to Claude, which says what can
// be made here (`catboat/assemblies`' words)
const start = () => {
  const path = document.querySelector("#members > a-link:not([data-ended])")?.getAttribute("data-path");
  const made = document.querySelector("#code > :is(a-migration, a-component, a-style)");
  $("start-add").textContent = path ? `claude mcp add --transport http blank ${location.origin}${path}` : "";
  $("start").hidden = !path || made !== null;
};
for (const doc of ["code", "members"])
  new MutationObserver(start).observe($(doc), { childList: true, subtree: true, attributes: true });
start();
$("start-copy").addEventListener("click", () => {
  void (navigator.clipboard?.writeText($("start-add").textContent) ?? Promise.reject(new Error("no clipboard"))).then(
    () => notice("Copied: paste it where you run Claude"),
    () => say("It couldn’t be copied here: select it, and copy it"),
  );
});
