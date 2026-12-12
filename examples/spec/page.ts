// The page: its doc element and each kind of thing it draws, which spec is open, its one line of words,
// and where to type.
import "lightsail/doc";
import "./components/a-spec.ts";
import "./components/the-spec.ts";
import "./components/a-point.ts";
import "lightsail/a-member";
import type { LightsailDoc } from "lightsail/doc";
import { sent } from "lightsail/thing";

import { told } from "./components/who.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const spec = $<LightsailDoc>("spec");
// who's in has changed (one come, gone, renamed): the points are told
new MutationObserver(told).observe($("members"), { childList: true, subtree: true, attributes: true });

/** A refusal (a doc's `no`), or a notice (a thing's `said`). */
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
const typed = (id: string, doc: LightsailDoc, kind: string, field = "name", more = {}) =>
  $<HTMLInputElement>(id).addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    const input = e.target as HTMLInputElement;
    say("");
    const text = input.value.trim();
    if (text) void sent(doc.write(kind, null, { [field]: text, ...more }), input);
  });
typed("new-spec", $("specs"), "a-spec");
typed("new-point", spec, "a-point", "text");
typed("new-member", $("members"), "a-member");
typed("new-agent", $("members"), "a-member", "name", { agent: 1 });
