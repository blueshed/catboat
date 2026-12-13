// Carried pocket deck (`/deck?link=…`): read-only live Deck · Timeline · Map view on a phone, no sign-in needed.
import "catboat/doc";
import "catboat/said";

import "./components/a-card.ts";
import "./components/japan-map.ts";
import "./components/the-deck.ts";
import type { JapanMap } from "./components/japan-map.ts";

const open = document.getElementById("open")!;
const here = document.getElementById("here")!;
const map = document.getElementById("map") as JapanMap;

for (const btn of open.querySelectorAll<HTMLButtonElement>(".views button"))
  btn.addEventListener("click", () => {
    open.dataset.view = btn.dataset.view!;
    for (const other of open.querySelectorAll<HTMLButtonElement>(".views button"))
      other.setAttribute("aria-selected", String(other === btn));
  });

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
