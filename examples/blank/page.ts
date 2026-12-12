// The page: nothing of its own but a way in. Its web components and styles are the code that is everyone's, kept
// in the store and drawn as they are told (`lightsail/code`); the assemblies waiting wait behind a button at the
// top, to be tried and approved (`an-assembly`); who's in is an avatar beside it (`the-members`), until the app
// places its own; and a refusal is said, or a notice (the last assembly approved), until the app says it its own way.
import "lightsail/doc";
import "lightsail/code";
import "lightsail/an-assembly";
// who's in, and the rows an app's page has of them, as lists' are
import "lightsail/the-members";

const $ = (id: string) => document.getElementById(id)!;
const say = (words: string, ok = false) => {
  $("no").textContent = words;
  $("no").toggleAttribute("ok", ok);
};
addEventListener("no", (e) => say((e as CustomEvent).detail));
addEventListener("said", (e) => say((e as CustomEvent).detail, true));
addEventListener("wrote", () => say(""));

// the button says how many assemblies wait; with none, it isn't there
const count = () => {
  const n = $("assemblies").querySelectorAll(":scope > an-assembly").length;
  $("assemblies-btn").textContent = n === 1 ? "1 assembly" : `${n} assemblies`;
  $("assemblies-btn").hidden = n === 0;
  if (n === 0 && $("assemblies-panel").matches(":popover-open")) $("assemblies-panel").hidePopover();
};
new MutationObserver(count).observe($("assemblies"), { childList: true });
count();
