// The page: its document element and each kind of thing it draws, which spec is open, its one line of words,
// and where to type.
import "../src/simple-doc.ts";
import "./components/a-spec.ts";
import "./components/the-spec.ts";
import "./components/a-point.ts";
import "./components/a-member.ts";
import type { SimpleDoc } from "../src/simple-doc.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const spec = $<SimpleDoc>("spec");

/** A refusal (a document's `no`), or a notice (a thing's `said`). */
const say = (words: string, ok = false) => {
  $("no").textContent = words;
  $("no").toggleAttribute("ok", ok);
};
addEventListener("no", (e) => say((e as CustomEvent).detail));
addEventListener("said", (e) => say((e as CustomEvent).detail, true));
addEventListener("write", () => say(""));

function here() {
  // a spec alone is opened here, whatever the address says
  const doc = location.hash.startsWith("#spec/") ? location.hash.slice(1) : "";
  spec.setAttribute("doc", doc);
  spec.parentElement!.hidden = !doc;
}
addEventListener("hashchange", here);
here();
// the spec that's open has gone: none is open
spec.addEventListener("gone", (e) => {
  if ((e as CustomEvent).detail.kind === "the-spec") location.hash = "";
});

/** Return writes what's typed (not while a word is still being composed); leaving the field doesn't. */
const typed = (id: string, doc: SimpleDoc, kind: string, field = "name", more = {}) =>
  $<HTMLInputElement>(id).addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    const input = e.target as HTMLInputElement;
    say("");
    if (input.value.trim()) doc.write(kind, null, { [field]: input.value.trim(), ...more });
    input.value = "";
  });
typed("new-spec", $("specs"), "a-spec");
typed("new-point", spec, "a-point", "text");
typed("new-member", $("members"), "a-member");
typed("new-agent", $("members"), "a-member", "name", { agent: 1 });
