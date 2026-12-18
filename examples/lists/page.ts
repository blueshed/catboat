// The page: its doc element and each kind of thing it draws, which list is open, its one line of words,
// and where to type. index.html names this file alone: Bun bundles what it imports.
import "catboat/doc";
import "catboat/said";
import "./components/a-list.ts";
import "./components/the-list.ts";
import "./components/an-item.ts";
import "./components/a-share.ts";
import "catboat/a-member";
import "catboat/a-link";
import type { CatboatDoc } from "catboat/doc";
import { route } from "catboat/route";
import { sent } from "catboat/thing";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const list = $<CatboatDoc>("list");

// a list opens beside the lists, its row marked there
route({
  places: { here: list, list: $("lists") },
  home: "lists",
  beside: { list: { list: "lists", row: "a-list" } },
  opened: () => {
    list.parentElement!.hidden = !list.hasAttribute("doc");
  },
});
// the list that's open has gone (deleted, or no longer shared with me): no list is open
list.addEventListener("gone", (e) => {
  if ((e as CustomEvent).detail.kind === "the-list") location.hash = "";
});

/** A form whose input's words, on submit, add a thing of that kind in that doc. */
function adds(id: string, doc: CatboatDoc, kind: string, field = "name") {
  const input = $<HTMLInputElement>(id);
  const form = input.form!;
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const words = String(new FormData(form).get(field) ?? "").trim();
    if (words) void sent(doc.add(kind, { [field]: words }), input);
  });
}
adds("new-list", $("lists"), "a-list");
adds("new-item", list, "an-item", "text");
adds("new-share", list, "a-share");
adds("new-member", $("members"), "a-member");
adds("new-link", $("members"), "a-link");
