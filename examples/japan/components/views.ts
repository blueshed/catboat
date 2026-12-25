// An open deck, looked at as its cards, as a timeline or on a map: each is the same cards in the same doc, and the page's
// stylesheet has them as `data-view` says. A card pressed is its pin picked, and a pin its card.
import type { JapanMap } from "./japan-map.ts";
import "./japan-map.ts";

/** `open` holds the views' buttons, the map, and the doc its cards are in (`#here`). */
export function views(open: HTMLElement) {
  const buttons = [...open.querySelectorAll<HTMLButtonElement>(".views button")];
  for (const button of buttons)
    button.addEventListener("click", () => {
      open.dataset.view = button.dataset.view!;
      for (const each of buttons) each.setAttribute("aria-pressed", String(each === button));
    });

  const here = open.querySelector<HTMLElement>("#here")!;
  const map = open.querySelector<JapanMap>("japan-map")!;
  let picked: HTMLElement | undefined;
  const draw = () => {
    const cards = [...here.querySelectorAll<HTMLElement>("a-card")];
    for (const card of cards) card.classList.toggle("picked", card === picked);
    map.show(cards, picked);
  };
  const pick = (card?: HTMLElement) => {
    picked = card;
    draw();
  };
  here.addEventListener("click", (e) => pick((e.target as Element).closest<HTMLElement>("a-card") ?? undefined));
  map.addEventListener("pick", (e) => pick((e as CustomEvent<HTMLElement>).detail));
  // once for all that comes of a change, and once for what came with the page
  new MutationObserver(draw).observe(here, { attributeFilter: ["rev"] });
  draw();
}
