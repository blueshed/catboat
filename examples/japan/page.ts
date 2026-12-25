// Japan's page: the decks, or the trip's calendar; and an open deck beside its list, looked at as cards, as a timeline or on
// a map.
import "catboat/doc";
import "catboat/said";
import "catboat/the-members";
import type { CatboatDoc } from "catboat/doc";
import { route } from "catboat/route";
import { adds } from "catboat/thing";

import "./components/a-card.ts";
import "./components/a-deck.ts";
import { number } from "./components/format.ts";
import "./components/the-deck.ts";
import { trip } from "./components/trip.ts";
import { views } from "./components/views.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const here = $<CatboatDoc>("here");
const list = $<CatboatDoc>("list");

trip($("calendar"), list);
views($("open"));
route({ places: { here, list }, home: "decks", beside: { deck: { list: "decks", row: "a-deck" } } });

// a deck deleted, by whoever it was, is left for the list of them
here.addEventListener("gone", (e) => {
  if ((e as CustomEvent<{ kind: string }>).detail.kind === "the-deck") location.hash = "#/decks";
});

// what is new is said in a dialog of its own, which closes once it is added
for (const what of ["new-deck", "new-stop"])
  $(what).addEventListener("click", () => $<HTMLDialogElement>(`${what}-dialog`).showModal());
adds($("add-deck"), (says) => list.add("a-deck", says));
adds($("add-card"), ({ mins, lat, lng, opt, ...words }) =>
  here.add("a-card", { ...words, mins: number(mins) ?? 60, lat: number(lat), lng: number(lng), opt: opt ? 1 : 0 }),
);
