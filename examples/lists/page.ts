// The page: its doc element and each kind of thing it draws, which list is open, its one line of words,
// and where to type. index.html names this file alone: Bun bundles what it imports.
import "lightsail/doc";
import "./components/a-list.ts";
import "./components/the-list.ts";
import "./components/an-item.ts";
import "./components/a-share.ts";
import "lightsail/a-member";
import "lightsail/a-link";
import type { LightsailDoc } from "lightsail/doc";
import { route } from "lightsail/route";
import { typed } from "lightsail/thing";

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

// a list opens beside the lists, its row marked there
route({ here: list, list: $("lists") }, "lists", { list: { list: "lists", row: "a-list" } }, () => {
  list.parentElement!.hidden = !list.hasAttribute("doc");
});
// the list that's open has gone (deleted, or no longer shared with me): no list is open
list.addEventListener("gone", (e) => {
  if ((e as CustomEvent).detail.kind === "the-list") location.hash = "";
});

/** A field whose words, on Return, are a thing of that kind in that doc. */
const adds = (id: string, doc: LightsailDoc, kind: string, field = "name") =>
  typed($<HTMLInputElement>(id), (words) => (say(""), doc.write(kind, null, { [field]: words })));
adds("new-list", $("lists"), "a-list");
adds("new-item", list, "an-item", "text");
adds("new-share", list, "a-share");
adds("new-member", $("members"), "a-member");
adds("new-link", $("members"), "a-link");
