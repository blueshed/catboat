import "catboat/doc";
import "catboat/said";
import "catboat/the-members";
import { sent, text } from "catboat/thing";

import "./components/a-calendar.ts";
import "./components/a-share.ts";
import "./components/an-event.ts";
import type { CalendarGrid } from "./components/calendar-grid.ts";
import "./components/calendar-grid.ts";
import { today } from "./components/format.ts";
import "./components/the-event.ts";
import type { TheEvent } from "./components/the-event.ts";
import "./components/the-window.ts";
import type { TheWindow } from "./components/the-window.ts";

const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector<T>(q)!;
const winDoc = $<
  HTMLElement & {
    add: (k: string, f: object, by?: Element) => Promise<string>;
    write: (k: string, key: string | number | null, f: object | null, by?: Element) => Promise<string>;
  }
>("#win");
const calsDoc = $<HTMLElement & { add: (k: string, f: object, by?: Element) => Promise<string> }>("#cals");
const evDoc = $("#ev");
const eventDialog = $<HTMLDialogElement>("#new-event-dialog");
const addEventForm = $<HTMLFormElement>("#add-event");
const gridEl = $<CalendarGrid>("#grid");

/** Each browser tab keeps its window id in `sessionStorage` so reloads keep the same window (Duplicate Tab copies
 * `sessionStorage`; `open_window` prunes `tab_window` rows untouched for 30 days). */
function tabId(): string {
  const key = "calendar-tab-id";
  let id = sessionStorage.getItem(key);
  if (!id) {
    id = `t-${crypto.randomUUID().slice(0, 8)}`;
    sessionStorage.setItem(key, id);
  }
  return id;
}

const myTab = tabId();
const myWindowDoc = `window/${myTab}`;
$<HTMLAnchorElement>("#event-close").href = `#/${myWindowDoc}`;

function syncCalendarSelects() {
  const cals = [...document.querySelectorAll("#cals > a-calendar")];
  const fill = (select: HTMLSelectElement, filter: (el: Element) => boolean) => {
    const items = cals.filter(filter);
    const sig = items.map((el) => `${el.getAttribute("key")}:${el.getAttribute("data-name")}`).join("|");
    if (select.dataset.sig === sig) return;
    const prev = select.value;
    select.dataset.sig = sig;
    select.replaceChildren(
      ...items.map((el) =>
        Object.assign(document.createElement("option"), {
          value: el.getAttribute("key") ?? "",
          textContent: el.getAttribute("data-name") ?? "",
        }),
      ),
    );
    if (prev && items.some((el) => el.getAttribute("key") === prev)) select.value = prev;
  };
  fill($<HTMLSelectElement>("#event-cal"), (el) => el.getAttribute("data-can_edit") === "1");
  fill($<HTMLSelectElement>("#share-cal"), (el) => el.getAttribute("data-mine") === "1");
  winDoc.querySelector<TheWindow>("the-window")?.syncCalendars();
  const ev = evDoc.querySelector<TheEvent>("the-event");
  ev?.syncCalendars();
}

calsDoc.addEventListener("changed", syncCalendarSelects);
syncCalendarSelects();

let ensuredWindow = "";
function ensureWindow(doc: string) {
  if (!doc.startsWith("window/") || ensuredWindow === doc) return;
  ensuredWindow = doc;
  void winDoc.add("the-window", { mode: "month", anchor: today() });
}

// the bar's month, week or agenda: the one looked at is marked, and from the calendars themselves none is
const tabs = [...document.querySelectorAll<HTMLButtonElement>(".tabs > button")];
const win = () => winDoc.querySelector<TheWindow>("the-window");
function syncTabs() {
  const mode = document.body.dataset.route === "calendars" ? "" : win()?.getAttribute("data-mode");
  for (const tab of tabs) tab.setAttribute("aria-pressed", String(tab.dataset.mode === mode));
}
winDoc.addEventListener("changed", syncTabs);
for (const tab of tabs)
  tab.addEventListener("click", () => {
    win()?.look({ mode: tab.dataset.mode! });
    if (document.body.dataset.route === "calendars") location.hash = `#/${winDoc.getAttribute("doc")}`;
  });

function go() {
  const raw = location.hash.replace(/^#\/?/, "") || myWindowDoc;
  const route = raw.split("/")[0]!;
  document.body.dataset.route = route;
  document.body.dataset.doc = raw;
  const isEvent = route === "event";
  const showWindow = route === "window" || isEvent;
  $("#window-pane").hidden = !showWindow;
  $("#calendars-pane").hidden = route !== "calendars";
  $("#event-pane").hidden = !isEvent;
  $("#event-backdrop").hidden = !isEvent;
  if (route === "window") {
    winDoc.setAttribute("doc", raw);
    ensureWindow(raw);
  } else if (!winDoc.getAttribute("doc")) {
    winDoc.setAttribute("doc", myWindowDoc);
    ensureWindow(myWindowDoc);
  }
  if (isEvent) evDoc.setAttribute("doc", raw);
  syncTabs();
}

function closeEventPanel() {
  location.hash = `#/${winDoc.getAttribute("doc") || myWindowDoc}`;
}

$("#event-backdrop").addEventListener("click", closeEventPanel);
addEventListener("keydown", (e) => {
  if ((e as KeyboardEvent).key !== "Escape" || document.body.dataset.route !== "event") return;
  if (eventDialog.open || evDoc.querySelector("the-event")?.shadowRoot?.querySelector("dialog[open]")) return;
  closeEventPanel();
});

addEventListener("hashchange", go);
go();

function openNewEvent(starts = `${today()}T09:00`, ends = `${today()}T10:00`) {
  addEventForm.querySelector<HTMLInputElement>('input[name="starts"]')!.value = starts;
  addEventForm.querySelector<HTMLInputElement>('input[name="ends"]')!.value = ends;
  eventDialog.showModal();
}

$("#new-event-btn").addEventListener("click", () => openNewEvent());
$("#new-event-cancel").addEventListener("click", () => eventDialog.close());
// a refusal is said in the dialog, not at the page's foot behind it, until it closes
const why = eventDialog.querySelector(".why")!;
eventDialog.addEventListener("no", (e) => {
  e.stopPropagation();
  why.textContent = (e as CustomEvent<string>).detail;
});
eventDialog.addEventListener("close", () => (why.textContent = ""));

gridEl.addEventListener("slot-create", (e) => {
  const { starts, ends } = (e as CustomEvent<{ starts: string; ends: string }>).detail;
  openNewEvent(starts, ends);
});

// put down, an event stays there until its doc says where it is: refused, it is drawn where it was
const put = async ({ key, starts, ends }: { key: string; starts: string; ends: string }) => {
  if (await winDoc.write("an-event", key, { starts, ends }, gridEl)) gridEl.draw();
};
gridEl.addEventListener("event-change", (e) => void put((e as CustomEvent<Parameters<typeof put>[0]>).detail));

addEventForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  const data = new FormData(form);
  const title = form.querySelector<HTMLInputElement>('input[name="title"]')!;
  const place = form.querySelector<HTMLInputElement>('input[name="location"]')!;
  const answer = winDoc.add(
    "an-event",
    {
      calendar: Number(data.get("calendar")),
      title: text(data, "title"),
      starts: text(data, "starts"),
      ends: text(data, "ends"),
      location: text(data, "location"),
    },
    form,
  );
  void sent(answer, title, place);
  void answer.then((no) => {
    if (!no) eventDialog.close();
  });
});

$<HTMLFormElement>("#add-calendar").addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  const data = new FormData(form);
  const name = form.querySelector<HTMLInputElement>('input[name="name"]')!;
  void sent(calsDoc.add("a-calendar", { name: text(data, "name"), colour: Number(data.get("colour")) }, form), name);
});

$<HTMLFormElement>("#add-share").addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  const data = new FormData(form);
  const name = form.querySelector<HTMLInputElement>('input[name="name"]')!;
  void sent(
    calsDoc.add(
      "a-share",
      {
        calendar: Number(data.get("calendar")),
        name: text(data, "name"),
        role: text(data, "role") || "view",
      },
      form,
    ),
    name,
  );
});
