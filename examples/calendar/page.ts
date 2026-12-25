// Calendar's page: what it looks at by month, week or agenda, an event open over it, and the calendars themselves.
import "catboat/doc";
import "catboat/said";
import "catboat/the-members";
import type { CatboatDoc } from "catboat/doc";
import { adds } from "catboat/thing";

import { choices } from "../choices.ts";
import { dayOf, minutesOf, timeAt, today } from "../days.ts";
import "../week-and-month.ts";
import type { Entry, WeekAndMonth } from "../week-and-month.ts";
import "./components/a-calendar.ts";
import "./components/a-share.ts";
import "./components/an-event.ts";
import "./components/the-event.ts";
import type { TheEvent } from "./components/the-event.ts";
import "./components/the-window.ts";
import type { TheWindow } from "./components/the-window.ts";

const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector<T>(q)!;
const things = (doc: Element, kind: string) => [...doc.querySelectorAll<HTMLElement>(kind)];

// Where it looks is its window: a doc of this tab's own, which is the same one when the page is loaded again
const TAB = "calendar-tab-id";
sessionStorage[TAB] ??= `t-${crypto.randomUUID().slice(0, 8)}`;
const mine = `window/${sessionStorage[TAB]}`;
const win = $<CatboatDoc>("#win");
const its = () => win.querySelector<TheWindow>("the-window");
const back = () => (location.hash = `#/${win.getAttribute("doc")}`);

/** Open a window, which is made the first time it is looked at. */
function look(doc: string) {
  if (win.getAttribute("doc") === doc) return;
  win.setAttribute("doc", doc);
  void win.add("the-window", { mode: "month", anchor: today() });
}

// The route: a window, `event/<id>` over it, or the calendars
function go() {
  const doc = location.hash.slice(2) || mine;
  const route = doc.split("/")[0]!;
  document.body.dataset.route = route;
  document.body.dataset.doc = doc;
  $("#window-pane").hidden = route === "calendars";
  $("#calendars-pane").hidden = route !== "calendars";
  $("#event-pane").hidden = $("#event-backdrop").hidden = route !== "event";
  if (route === "window") look(doc);
  else if (!win.getAttribute("doc")) look(mine);
  if (route === "event") $("#ev").setAttribute("doc", doc);
  $<HTMLAnchorElement>("#event-close").href = `#/${win.getAttribute("doc")}`;
  draw();
}

// The window's events, in its days or as its agenda: drawn once for all that comes of a change
const days = $<WeekAndMonth>("week-and-month");
const modes = [...document.querySelectorAll<HTMLButtonElement>(".tabs > button")];
function draw() {
  const { mode, anchor } = its()?.dataset ?? {};
  // from the calendars themselves, neither the month, the week nor the agenda is looked at
  const on = document.body.dataset.route !== "calendars";
  for (const each of modes) each.setAttribute("aria-pressed", String(on && each.dataset.mode === mode));
  if (!mode) return;
  $("#window-pane").dataset.mode = mode;
  const events = things(win, "an-event");
  if (mode !== "agenda") return days.show({ mode: mode as "month" | "week", at: anchor!, entries: events.map(entry) });
  // a day is named once, by its first event
  events.forEach((event, n) => {
    const before = events[n - 1]?.dataset.starts ?? "";
    event.toggleAttribute("new-day", dayOf(event.dataset.starts!) !== dayOf(before));
  });
}
// once for all that comes of a change
new MutationObserver(draw).observe(win, { attributeFilter: ["rev"] });

function entry(event: HTMLElement): Entry {
  const { title, starts, ends, colour, can_edit } = event.dataset;
  const key = event.getAttribute("key")!;
  const hue = `var(--m${colour})`;
  return { key, title: title!, starts: starts!, ends: ends!, hue, href: `#/event/${key}`, editable: can_edit === "1" };
}

/** A time as the store has it: the last of a day is 23:59. */
const kept = (time: string) => timeAt(dayOf(time), Math.min(1439, minutesOf(time)));
days.asks = {
  move: ({ key }, starts, ends) => win.write("an-event", key, { starts: kept(starts), ends: kept(ends) }, days),
  open: (day) => its()!.look({ mode: "week", anchor: day }),
  press: (starts, ends) => newEvent(starts, kept(ends)),
};
for (const each of modes)
  each.addEventListener("click", () => {
    its()?.look({ mode: each.dataset.mode! });
    if (document.body.dataset.route === "calendars") back();
  });

// An event open over it is closed by its ×, the page behind it, or Esc (which closes a dialog first), and once it is gone
const dialog = $<HTMLDialogElement>("#new-event-dialog");
$("#event-backdrop").addEventListener("click", back);
$("#ev").addEventListener("gone", back);
document.addEventListener("keydown", (e) => {
  const asks = dialog.open || $("the-event")?.shadowRoot?.querySelector("dialog[open]");
  if (e.key === "Escape" && document.body.dataset.route === "event" && !asks) back();
});

function newEvent(starts = `${today()}T09:00`, ends = `${today()}T10:00`) {
  $<HTMLInputElement>(`#add-event [name="starts"]`).value = starts;
  $<HTMLInputElement>(`#add-event [name="ends"]`).value = ends;
  dialog.showModal();
}
$("#new-event-btn").addEventListener("click", () => newEvent());

// The calendars to choose from: one an event may go in, and one of my own to share
const cals = $<CatboatDoc>("#cals");
const offer = () => {
  const those = (which: string) =>
    things(cals, "a-calendar")
      .filter((cal) => cal.dataset[which] === "1")
      .map((cal): [string, string] => [cal.getAttribute("key")!, cal.dataset.name!]);
  choices($("#event-cal"), those("can_edit"));
  choices($("#share-cal"), those("mine"));
  its()?.syncCalendars();
  $<TheEvent>("the-event")?.syncCalendars();
};
cals.addEventListener("changed", offer);
offer();

adds($("#add-event"), ({ calendar, ...says }) => win.add("an-event", { ...says, calendar: Number(calendar) }));
adds($("#add-calendar"), ({ name, colour }) => cals.add("a-calendar", { name, colour: Number(colour) }));
adds($("#add-share"), ({ calendar, name, role }) => cals.add("a-share", { calendar: Number(calendar), name, role }));

addEventListener("hashchange", go);
go();
