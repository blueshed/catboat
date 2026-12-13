// Japan: decks and calendar on the left, one open deck on the right switching live between Deck, Timeline and Map
// views over the exact same `<catboat-doc>` elements.
import "catboat/doc";
import "catboat/said";
import "catboat/the-members";
import type { CatboatDoc } from "catboat/doc";
import { route } from "catboat/route";

import "./components/a-card.ts";
import "./components/a-deck.ts";
import "./components/a-plan.ts";
import "./components/japan-calendar.ts";
import "./components/japan-map.ts";
import "./components/the-deck.ts";
import type { JapanMap } from "./components/japan-map.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const here = $<CatboatDoc>("here");
const list = $<CatboatDoc>("list");
const open = $("open");
const map = $<JapanMap>("map");

route({ here, list }, "decks", { deck: { list: "decks", row: "a-deck" } });

// Deleted deck: return cleanly to the decks list
here.addEventListener("gone", (e) => {
  if ((e as CustomEvent).detail.kind === "the-deck") location.hash = "#/decks";
});

// Switch Deck / Timeline / Map purely by setting `data-view` on `#open` — same live DOM, zero extra queries
for (const btn of open.querySelectorAll<HTMLButtonElement>(".views button"))
  btn.addEventListener("click", () => {
    const view = btn.dataset.view!;
    open.dataset.view = view;
    for (const other of open.querySelectorAll<HTMLButtonElement>(".views button"))
      other.setAttribute("aria-selected", String(other === btn));
  });

// Synchronise card selection between the map pins and the live `<a-card>` elements
const highlight = (key: string) => {
  for (const el of here.querySelectorAll("a-card"))
    if (el.getAttribute("key") === key) el.setAttribute("data-picked", "1");
    else el.removeAttribute("data-picked");
};
map.addEventListener("pick-card", (e) => highlight((e as CustomEvent<string>).detail));
here.addEventListener("focus-card", (e) => {
  const key = (e as CustomEvent<string>).detail;
  highlight(key);
  map.pick(key);
});

// Add deck
const deckForm = $<HTMLFormElement>("add-deck");
deckForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = new FormData(deckForm);
  const str = (k: string) => String(data.get(k) ?? "").trim();
  if (!str("name")) return;
  const no = await list.write("a-deck", null, {
    name: str("name"),
    place: str("place") || null,
    day: str("day") || null,
  });
  if (!no) deckForm.reset();
});

// Add stop card to the open deck
const cardForm = $<HTMLFormElement>("add-card");
cardForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = new FormData(cardForm);
  const str = (k: string) => String(data.get(k) ?? "").trim();
  const num = (k: string) => (str(k) === "" ? null : Number(str(k)));
  if (!str("name")) return;
  const no = await here.write("a-card", null, {
    name: str("name"),
    mode: str("mode") || "see",
    start: str("start") || null,
    mins: num("mins") ?? 60,
    area: str("area") || null,
    lat: num("lat"),
    lng: num("lng"),
    opt: data.get("opt") ? 1 : 0,
  });
  if (!no) cardForm.reset();
});
