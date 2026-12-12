// The page: its doc element and each kind of thing it draws, which spec is open, its one line of words,
// and where to type.
import "lightsail/doc";
import "./components/a-spec.ts";
import "./components/the-spec.ts";
import "./components/a-point.ts";
import "lightsail/a-member";
import type { LightsailDoc } from "lightsail/doc";
import { route } from "lightsail/route";
import { typed } from "lightsail/thing";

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

// a spec opens beside the specs, its row marked there
route({ here: spec, list: $("specs") }, "specs", { spec: { list: "specs", row: "a-spec" } }, () => {
  spec.parentElement!.hidden = !spec.hasAttribute("doc");
});
// the spec that's open has gone: none is open
spec.addEventListener("gone", (e) => {
  if ((e as CustomEvent).detail.kind === "the-spec") location.hash = "";
});

/** A field whose words, on Return, are a thing of that kind in that doc. */
const adds = (id: string, doc: LightsailDoc, kind: string, field = "name", more = {}) =>
  typed($<HTMLInputElement>(id), (words) => (say(""), doc.write(kind, null, { [field]: words, ...more })));
adds("new-spec", $("specs"), "a-spec");
adds("new-point", spec, "a-point", "text");
adds("new-member", $("members"), "a-member");
adds("new-agent", $("members"), "a-member", "name", { agent: 1 });
