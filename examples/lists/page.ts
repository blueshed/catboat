// The page: its doc element and each kind of thing it draws, which list is open, its one line of words,
// and where to type. index.html names this file alone: Bun bundles what it imports.
import "lightsail/doc";
import "./components/a-list.ts";
import "./components/the-list.ts";
import "./components/an-item.ts";
import "./components/a-share.ts";
import "./components/a-member.ts";
import "lightsail/a-link";
import type { LightsailDoc } from "lightsail/doc";
import { sent } from "lightsail/thing";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const list = $<LightsailDoc>("list");

/** A refusal (a doc's `no`), or a notice (a thing's `said`). */
const say = (words: string, ok = false) => {
  $("no").textContent = words;
  $("no").toggleAttribute("ok", ok);
};
addEventListener("no", (e) => say((e as CustomEvent).detail));
addEventListener("said", (e) => say((e as CustomEvent).detail, true));
// what it said before is done with once something is written
addEventListener("write", () => say(""));

function here() {
  // a list alone is opened here, whatever the address says
  const doc = location.hash.startsWith("#list/") ? location.hash.slice(1) : "";
  list.setAttribute("doc", doc);
  list.parentElement!.hidden = !doc;
}
addEventListener("hashchange", here);
here();
// the list that's open has gone (deleted, or no longer shared with me): no list is open
list.addEventListener("gone", (e) => {
  if ((e as CustomEvent).detail.kind === "the-list") location.hash = "";
});

const typed = (id: string, doc: LightsailDoc, kind: string, field = "name") =>
  // Return writes what's typed; leaving the field doesn't
  $<HTMLInputElement>(id).addEventListener("keydown", (e) => {
    // Return while a word is still being composed (an IME) is the word's
    if (e.key !== "Enter" || e.isComposing) return;
    const input = e.target as HTMLInputElement;
    say("");
    const text = input.value.trim();
    if (text) void sent(doc.write(kind, null, { [field]: text }), input);
  });
typed("new-list", $("lists"), "a-list");
typed("new-item", list, "an-item", "text");
typed("new-share", list, "a-share");
typed("new-member", $("members"), "a-member");
typed("new-link", $("members"), "a-link");
