import "catboat/doc";
import "catboat/said";
import "catboat/the-members";
import { sent } from "catboat/thing";

import "./components/a-calendar.ts";
import "./components/a-share.ts";
import "./components/an-event.ts";
import "./components/calendar-grid.ts";
import { DEFAULT_DAY } from "./components/format.ts";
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
const gridEl = $("#grid");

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
$<HTMLAnchorElement>("#nav-cal").href = `#/${myWindowDoc}`;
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
  const w = winDoc.querySelector<TheWindow>("the-window");
  w?.syncCalendars();
  const ev = evDoc.querySelector<TheEvent>("the-event");
  ev?.syncCalendars();
}

const calsObserver = new MutationObserver(syncCalendarSelects);
calsObserver.observe(calsDoc, { childList: true, subtree: true, attributes: true });
syncCalendarSelects();

let ensuredWindow = "";
function ensureWindow(doc: string) {
  if (!doc.startsWith("window/") || ensuredWindow === doc) return;
  ensuredWindow = doc;
  void winDoc.add("the-window", { mode: "month", anchor: DEFAULT_DAY });
}

function go() {
  const raw = location.hash.replace(/^#\/?/, "") || myWindowDoc;
  const route = raw.split("/")[0]!;
  document.body.dataset.route = route;
  document.body.dataset.doc = raw;
  for (const a of document.querySelectorAll<HTMLAnchorElement>("nav a[data-to]")) {
    const match = a.dataset.to!.split(" ").includes(route);
    if (match) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  const isEvent = route === "event";
  const showWindow = route === "window" || isEvent;
  $("#window-pane").hidden = !showWindow;
  $("#calendars-pane").hidden = route !== "calendars";
  $("#event-pane").hidden = !isEvent;
  $("#event-backdrop").hidden = !isEvent;
  if (route === "window") {
    winDoc.setAttribute("doc", raw);
    ensureWindow(raw);
  } else if (isEvent) {
    if (!winDoc.getAttribute("doc")) {
      winDoc.setAttribute("doc", myWindowDoc);
      ensureWindow(myWindowDoc);
    }
    evDoc.setAttribute("doc", raw);
  }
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

function openNewEvent(starts = `${DEFAULT_DAY}T09:00`, ends = `${DEFAULT_DAY}T10:00`) {
  addEventForm.querySelector<HTMLInputElement>('input[name="starts"]')!.value = starts;
  addEventForm.querySelector<HTMLInputElement>('input[name="ends"]')!.value = ends;
  eventDialog.showModal();
}

$("#new-event-btn").addEventListener("click", () => openNewEvent());
$("#new-event-cancel").addEventListener("click", () => eventDialog.close());

gridEl.addEventListener("slot-create", (e) => {
  const { starts, ends } = (e as CustomEvent<{ starts: string; ends: string }>).detail;
  openNewEvent(starts, ends);
});

gridEl.addEventListener("event-change", (e) => {
  const { key, starts, ends } = (e as CustomEvent<{ key: string; starts: string; ends: string }>).detail;
  void winDoc.write("an-event", key, { starts, ends }, gridEl);
});

addEventForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  const data = new FormData(form);
  const title = form.querySelector<HTMLInputElement>('input[name="title"]')!;
  const place = form.querySelector<HTMLInputElement>('input[name="location"]')!;
  const answer = winDoc.add(
    "an-event",
    {
      calendar: Number(data.get("calendar")),
      title: String(data.get("title") ?? ""),
      starts: String(data.get("starts") ?? ""),
      ends: String(data.get("ends") ?? ""),
      location: String(data.get("location") ?? ""),
    },
    form,
  );
  await sent(answer, title, place);
  if (!(await answer)) eventDialog.close();
});

$<HTMLFormElement>("#add-calendar").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  const data = new FormData(form);
  const name = form.querySelector<HTMLInputElement>('input[name="name"]')!;
  await sent(
    calsDoc.add("a-calendar", { name: String(data.get("name") ?? ""), colour: Number(data.get("colour")) }, form),
    name,
  );
});

$<HTMLFormElement>("#add-share").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  const data = new FormData(form);
  const name = form.querySelector<HTMLInputElement>('input[name="name"]')!;
  await sent(
    calsDoc.add(
      "a-share",
      {
        calendar: Number(data.get("calendar")),
        name: String(data.get("name") ?? ""),
        role: String(data.get("role") ?? "view"),
      },
      form,
    ),
    name,
  );
});
