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
import type { JapanCalendar } from "./components/japan-calendar.ts";
import "./components/japan-calendar.ts";
import { type JapanMap, wireDeckView } from "./components/japan-map.ts";
import "./components/the-deck.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const here = $<CatboatDoc>("here");
const list = $<CatboatDoc>("list");
const open = $("open");
const map = $<JapanMap>("map");
const calendar = $<JapanCalendar>("calendar");

route({ places: { here, list }, home: "decks", beside: { deck: { list: "decks", row: "a-deck" } } });

// A stop put down on the calendar stays there until its doc says where it is: refused, it is drawn where it was.
const put = async ({ key, fields }: { key: string; fields: Record<string, unknown> }) => {
  if (await list.write("a-plan", key, fields, calendar)) calendar.draw();
};
calendar.addEventListener("plan-change", (e) => void put((e as CustomEvent<Parameters<typeof put>[0]>).detail));

// Deleted deck: return cleanly to the decks list
here.addEventListener("gone", (e) => {
  if ((e as CustomEvent<{ kind: string }>).detail.kind === "the-deck") location.hash = "#/decks";
});

wireDeckView(open, here, map);

/** What is new is said in a dialog of its own: `made` of what its form says, once it has a name. It closes once that is
 * added; where it is refused, why is said in it, not at the page's foot behind it. */
function adds(name: string, form: HTMLFormElement, doc: CatboatDoc, kind: string, made: (says: Says) => object) {
  const dialog = $<HTMLDialogElement>(`${name}-dialog`);
  const why = dialog.querySelector(".why")!;
  $(name).addEventListener("click", () => dialog.showModal());
  form.querySelector("[type=button]")!.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => (why.textContent = ""));
  dialog.addEventListener("no", (e) => {
    e.stopPropagation();
    why.textContent = (e as CustomEvent<string>).detail;
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const says: Says = (field) => text(data, field).trim() || null;
    if (!says("name")) return;
    void doc.add(kind, { name: says("name"), ...made(says) }, form).then((no) => {
      if (no) return;
      form.reset();
      dialog.close();
    });
  });
}
type Says = (field: string) => string | null;

adds("new-deck", $("add-deck"), list, "a-deck", (says) => ({ place: says("place"), day: says("day") }));

const number = (words: string | null) => (words === null ? null : Number(words));
adds("new-stop", $("add-card"), here, "a-card", (says) => ({
  mode: says("mode"),
  start: says("start"),
  mins: number(says("mins")) ?? 60,
  area: says("area"),
  lat: number(says("lat")),
  lng: number(says("lng")),
  opt: says("opt") ? 1 : 0,
}));
