// Japan: decks and calendar on the left, one open deck on the right switching live between Deck, Timeline and Map
// views over the exact same `<catboat-doc>` elements.
import "catboat/doc";
import "catboat/said";
import "catboat/the-members";
import type { CatboatDoc } from "catboat/doc";
import { route } from "catboat/route";
import { text } from "catboat/thing";

import "./components/a-card.ts";
import "./components/a-deck.ts";
import "./components/a-plan.ts";
import "./components/japan-calendar.ts";
import { type JapanMap, wireDeckView } from "./components/japan-map.ts";
import "./components/the-deck.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const here = $<CatboatDoc>("here");
const list = $<CatboatDoc>("list");
const open = $("open");
const map = $<JapanMap>("map");

route({ places: { here, list }, home: "decks", beside: { deck: { list: "decks", row: "a-deck" } } });

// Deleted deck: return cleanly to the decks list
here.addEventListener("gone", (e) => {
  if ((e as CustomEvent<{ kind: string }>).detail.kind === "the-deck") location.hash = "#/decks";
});

wireDeckView(open, here, map);

// Add deck
const deckForm = $<HTMLFormElement>("add-deck");
deckForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const data = new FormData(deckForm);
  const str = (k: string) => text(data, k).trim();
  if (!str("name")) return;
  void list
    .add("a-deck", {
      name: str("name"),
      place: str("place") || null,
      day: str("day") || null,
    })
    .then((no) => {
      if (!no) deckForm.reset();
    });
});

// Add stop card to the open deck
const cardForm = $<HTMLFormElement>("add-card");
cardForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const data = new FormData(cardForm);
  const str = (k: string) => text(data, k).trim();
  const num = (k: string) => (str(k) === "" ? null : Number(str(k)));
  if (!str("name")) return;
  void here
    .add("a-card", {
      name: str("name"),
      mode: str("mode") || "see",
      start: str("start") || null,
      mins: num("mins") ?? 60,
      area: str("area") || null,
      lat: num("lat"),
      lng: num("lng"),
      opt: data.get("opt") ? 1 : 0,
    })
    .then((no) => {
      if (!no) cardForm.reset();
    });
});
