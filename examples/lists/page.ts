// The page: its doc element and each kind of thing it draws, which list is open, its one line of words,
// where to type, and who to share with. index.html names this file alone: Bun bundles what it imports.
import "catboat/doc";
import "catboat/said";
import "./components/a-list.ts";
import "./components/the-list.ts";
import "./components/an-item.ts";
import "./components/a-share.ts";
import "catboat/the-members";
import "catboat/the-undo";
import type { CatboatDoc } from "catboat/doc";
import { route } from "catboat/route";
import { sent, text } from "catboat/thing";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const list = $<CatboatDoc>("list");

// a list opens beside the lists, its row marked there
route({
  places: { here: list, list: $("lists") },
  home: "lists",
  beside: { list: { list: "lists", row: "a-list" } },
});
// the list that's open has gone (deleted, or no longer shared with me): no list is open
list.addEventListener("gone", (e) => {
  if ((e as CustomEvent<{ kind: string }>).detail.kind === "the-list") location.hash = "";
});

/** A form whose input's words, on submit, add a thing of that kind in that doc. */
function adds(id: string, doc: CatboatDoc, kind: string, field = "name") {
  const input = $<HTMLInputElement>(id);
  const form = input.form!;
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const words = text(form, field).trim();
    if (words) void sent(doc.add(kind, { [field]: words }), input);
  });
}
adds("new-list", $("lists"), "a-list");
adds("new-item", list, "an-item", "text");

// who to share it with: whoever is in and hasn't got it, a button each
const sharing = $<HTMLDialogElement>("sharing");
list.addEventListener("share", () => {
  const has = [...list.querySelectorAll("a-share")].map((s) => s.getAttribute("key"));
  const others = [...$("members").querySelectorAll(`a-member:not([data-me="1"])`)]
    .filter((m) => !has.includes(m.getAttribute("key")))
    .map((m) => {
      const name = m.getAttribute("data-name");
      const button = Object.assign(document.createElement("button"), { type: "button", textContent: name });
      button.addEventListener("click", () => {
        sharing.close();
        void list.add("a-share", { name });
      });
      return button;
    });
  $("others").replaceChildren(...others);
  $("nobody").hidden = others.length > 0;
  sharing.showModal();
});
