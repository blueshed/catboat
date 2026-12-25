// Japan staff page in happy-dom against the real server: Deck, Timeline and Map views over one `<catboat-doc>`,
// map pins & zoom/fit controls, QR pocket dialog, inline card editing, photo uploads, and calendar route.
import { afterAll, beforeAll, expect, jest, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import type { CatboatDoc } from "catboat/doc";
import { folder } from "catboat/files";

import type { JapanMap } from "../../examples/japan/components/japan-map.ts";
import { japan } from "../../examples/japan/server.ts";
import { browser, drawn, enter, leave, part, until } from "../dom.ts";

const dir = `${tmpdir()}/catboat-japan-page-${process.pid}`;
const { db, server } = japan(":memory:", 0, "foo", undefined, folder(dir));
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const all = <T extends HTMLElement = HTMLElement>(q: string) => [...document.querySelectorAll<T>(q)];

beforeAll(async () => {
  enter(`http://localhost:${server.port}/`);
  const html = await Bun.file(new URL("../../examples/japan/index.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(html.indexOf(">", html.indexOf("<body")) + 1, html.indexOf("<script"));
  browser.link = "foo";
  await import("../../examples/japan/page.ts");
  await until(() => all("#list > a-deck").length === 3, "three seeded decks");
});

afterAll(async () => {
  await leave();
  await server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test("decks list, opening Kyoto, switching Deck / Timeline / Map views, map pins and QR pocket dialog", async () => {
  const firstDeck = all("#list > a-deck")[0]!;
  expect(part(firstDeck, "words").textContent).toBe("Day in Kyoto");
  expect(part(firstDeck, "meta").textContent).toContain("4 stops");

  // Open deck/1
  location.hash = "#/deck/1";
  await until(() => $(`#here > the-deck[key="1"]`) && all("#here > a-card").length === 7, "Kyoto deck loaded");
  const theDeck = $("#here > the-deck");
  const firstCard = all("#here > a-card")[0]!;
  expect(part(firstCard, "seq").textContent).toBe("#1");
  expect(part(firstCard, "time").textContent).toBe("07:30–09:00 · 1h 30m");

  // Copy pocket link & open QR dialog
  const copied: string[] = [];
  const clipboard = spyOn(navigator.clipboard, "writeText").mockImplementation(async (t) => void copied.push(t));
  part(theDeck, "link").click();
  await until(() => copied.length === 1, "pocket link copied");
  expect(copied[0]).toContain("/deck?link=");
  clipboard.mockRestore();

  part(theDeck, "qr").click();
  const qrDialog = part<HTMLDialogElement>(theDeck, "qr-dialog");
  expect(qrDialog.open).toBe(true);
  expect(part(theDeck, "qr-code").innerHTML).toContain("<svg ");
  qrDialog.close("");

  // Switch between Timeline, Map, and Deck views over the same `<catboat-doc>`
  const tabs = all(".views button");
  tabs[1]!.click();
  expect($("#open").dataset.view).toBe("timeline");
  tabs[2]!.click();
  expect($("#open").dataset.view).toBe("map");

  // Map plots pins & route polyline and responds to pin click, card click, zoom and fit
  const map = $<JapanMap>("japan-map");
  const pins = [...map.shadowRoot!.querySelectorAll<HTMLButtonElement>(`[part~="pin"]`)];
  expect(pins.length).toBe(7);
  expect(map.shadowRoot!.querySelector(`[part~="line"]`)!.getAttribute("points")).not.toBe("");
  pins[0]!.click();
  expect(firstCard.classList.contains("picked")).toBe(true);
  expect(part(map, "picked").textContent).toContain("Fushimi Inari at dawn");

  const secondCard = all("#here > a-card")[1]!;
  secondCard.click();
  expect(secondCard.classList.contains("picked")).toBe(true);
  expect(firstCard.classList.contains("picked")).toBe(false);

  part(map, "zoom-in").click();
  part(map, "zoom-out").click();
  part(map, "fit").click();

  // from one end of Japan to the other, it is as far away as it goes
  const stop = (key: string, lat: string, lng: string) => {
    const card = document.createElement("a-card");
    Object.assign(card.dataset, { seq: key, mode: "see", name: key, lat, lng });
    return card;
  };
  const whole = document.createElement("japan-map") as JapanMap;
  whole.show([stop("1", "45.52", "141.94"), stop("2", "24.34", "124.16")]);
  expect(part<HTMLImageElement>(whole, "tile").src).toStartWith("https://tile.openstreetmap.org/6/");

  tabs[0]!.click();
  expect($("#open").dataset.view).toBe("deck");
});

test("adding a deck, adding/editing/swapping/ticking/uploading photo/removing a card, and deleting a deck", async () => {
  // Add deck in its dialog, which Cancel closes too (empty name ignored first)
  const deckForm = $<HTMLFormElement>("#add-deck");
  const newDeck = $<HTMLDialogElement>("#new-deck-dialog");
  $("#new-deck").click();
  expect(newDeck.open).toBe(true);
  newDeck.querySelector<HTMLButtonElement>("form[method=dialog] button")!.click();
  expect(newDeck.open).toBe(false);
  $("#new-deck").click();
  deckForm.dispatchEvent(new Event("submit", { cancelable: true }));
  $<HTMLInputElement>(`#add-deck input[name="name"]`).value = "Day in Uji";
  $<HTMLInputElement>(`#add-deck input[name="place"]`).value = "Uji";
  $<HTMLInputElement>(`#add-deck input[name="day"]`).value = "2026-11-15";
  deckForm.dispatchEvent(new Event("submit", { cancelable: true }));
  await until(() => all("#list > a-deck").length === 4 && !newDeck.open, "Uji deck added");
  const uji = all("#list > a-deck").find((d) => d.getAttribute("data-name") === "Day in Uji")!;
  const ujiKey = uji.getAttribute("key")!;

  location.hash = `#/deck/${ujiKey}`;
  await until(() => $(`#here > the-deck[key="${ujiKey}"]`), "Uji deck opened");
  // Empty deck shows map empty state
  expect(part($("japan-map"), "empty").hidden).toBe(false);

  // Add a card (empty name ignored first; why it is refused is said in its dialog, and gone when that closes)
  const cardForm = $<HTMLFormElement>("#add-card");
  const newStop = $<HTMLDialogElement>("#new-stop-dialog");
  const why = newStop.querySelector("[role=alert]")!;
  $("#new-stop").click();
  cardForm.dispatchEvent(new Event("submit", { cancelable: true }));
  $<HTMLInputElement>(`#add-card input[name="name"]`).value = "Byodo-in";
  $<HTMLSelectElement>(`#add-card select[name="mode"]`).value = "see";
  $<HTMLInputElement>(`#add-card input[name="start"]`).value = "10:00";
  $<HTMLInputElement>(`#add-card input[name="mins"]`).value = "60";
  $<HTMLInputElement>(`#add-card input[name="area"]`).value = "Uji River";
  $<HTMLInputElement>(`#add-card input[name="lat"]`).value = "99";
  $<HTMLInputElement>(`#add-card input[name="lng"]`).value = "135.8077";
  cardForm.dispatchEvent(new Event("submit", { cancelable: true }));
  await until(() => why.textContent, "refused");
  expect([why.textContent, newStop.open, $("#no").textContent]).toEqual(["latitude is between -90 and 90", true, ""]);
  $<HTMLInputElement>(`#add-card input[name="lat"]`).value = "34.8893";
  cardForm.dispatchEvent(new Event("submit", { cancelable: true }));
  await until(() => $("#here > a-card") && !newStop.open, "Byodo-in card added");
  expect(why.textContent).toBe("");
  const card = $("#here > a-card");

  // Tick visited and toggle option
  part(card, "tick").click();
  await until(() => card.getAttribute("data-done") === "1", "card visited");
  part(card, "swap").click();
  await until(() => card.getAttribute("data-opt") === "1", "moved to options");
  expect(part(card, "seq").textContent).toBe("Option");
  part(card, "swap").click();
  await until(() => card.getAttribute("data-opt") === "0", "back in plan");

  // Open inline editor, cancel, then edit and save
  part(card, "toggle-edit").click();
  expect(part(card, "editor").hidden).toBe(false);
  const [notes, photo] = [part<HTMLTextAreaElement>(card, "f-notes"), part<HTMLInputElement>(card, "f-photo")];
  // left without a Save, what was written goes, by Cancel or by Edit again
  const name = part<HTMLInputElement>(card, "f-name");
  const [was, wasNotes] = [name.value, notes.value];
  for (const leaves of ["cancel", "toggle-edit"]) {
    name.value = "Not this";
    part(card, leaves).click();
    expect(part(card, "editor").hidden).toBe(true);
    await until(() => name.value === was && notes.value === wasNotes, "the card says what the doc does");
    part(card, "toggle-edit").click();
  }
  // each field is left for the next, which draws the card again: what was written stays, and is saved
  for (const [field, words] of [
    [notes, "Phoenix Hall on the 10-yen coin."],
    [photo, "https://example.com/byodoin.jpg"],
  ] as const) {
    field.focus();
    field.value = words;
    field.blur();
    await drawn();
  }
  part(card, "editor").dispatchEvent(new Event("submit", { cancelable: true }));
  await until(() => card.getAttribute("data-notes") === "Phoenix Hall on the 10-yen coin.", "notes saved");
  expect(part(card, "unphoto").hidden).toBe(false);
  part(card, "unphoto").click();
  await until(() => !card.hasAttribute("data-photo"), "photo cleared");

  // Upload a photo file through `catboat/files`
  const pick = part<HTMLInputElement>(card, "pick");
  const fake = new File(["pngbytes"], "uji.png", { type: "image/png" });
  Object.defineProperty(pick, "files", { value: [fake], configurable: true });
  part(card, "attach").click();
  pick.dispatchEvent(new Event("change"));
  await until(() => card.hasAttribute("data-file"), "file attached");
  expect(part<HTMLImageElement>(card, "pic").src).toContain("/file/");

  // Remove card (tap twice)
  part(card, "drop").click();
  part(card, "drop").click();
  await until(() => !$("#here > a-card"), "card removed");

  // Delete deck via <dialog> confirm -> returns to #/decks
  const deckEl = $("#here > the-deck");
  part(deckEl, "drop").click();
  part<HTMLDialogElement>(deckEl, "ask").close("sure");
  await until(() => location.hash === "#/decks" && all("#list > a-deck").length === 3, "deck deleted");
});

const pointer = (el: EventTarget, type: string, x: number, y: number, button = 0, pointerType = "mouse", id = 1) => {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(ev, {
    clientX: { value: x },
    clientY: { value: y },
    button: { value: button },
    pointerType: { value: pointerType },
    pointerId: { value: id },
  });
  el.dispatchEvent(ev);
};
const rect = (el: Element, left: number, top: number, width: number, height: number) => {
  el.getBoundingClientRect = () => new DOMRect(left, top, width, height);
};

/** Where a stop is drawn in the week, and what is said of it there: `2026-11-14 07:30–09:00 · Fushimi Inari at dawn …`. */
const shown = (key: string) => {
  const card = $("week-and-month").shadowRoot!.querySelector<HTMLElement>(`[part~="col"] > [data-key="${key}"]`);
  return card ? `${card.parentElement!.dataset.day} ${card.title}` : "";
};
const showing = (key: string, words: string) => until(() => shown(key).startsWith(words), `it is drawn at ${words}`);

test("calendar route renders a spatial Week time-grid and Month grid with direct drag-to-move and resize", async () => {
  location.hash = "#/calendar";
  await until(() => all("#list > a-plan").length === 18, "all 18 planned stops in calendar");
  const first = all("#list > a-plan")[0]!;
  const firstKey = first.getAttribute("key")!;

  const cal = $("week-and-month");
  const heading = $("#calendar h1");
  const press = (which: string) => $(`#calendar ${which}`).click();
  const events = () => [...cal.shadowRoot!.querySelectorAll<HTMLElement>(`[part~="event"]`)];
  await until(() => events().length === 18, "each in its day");
  expect(events()[0]!.querySelector<HTMLAnchorElement>(`[part~="event-link"]`)!.hash).toBe("#/deck/1");
  // Valid HTML: resize buttons are siblings of <a>, never nested inside <a>.
  expect(cal.shadowRoot!.querySelector("a button")).toBeNull();
  expect(heading.textContent).toBe("14 – 20 Nov 2026");

  const planRow = () => $(`#list > a-plan[key="${firstKey}"]`);
  const weekCard = () => cal.shadowRoot!.querySelector<HTMLElement>(`[part~="event"][data-key="${firstKey}"]`)!;

  // Non-primary click is ignored; Escape and pointercancel cancel active drag without writing, deferring mid-drag draws.
  const satCol = cal.shadowRoot!.querySelector<HTMLElement>(`[part~="col"][data-day="2026-11-14"]`)!;
  const sunCol = cal.shadowRoot!.querySelector<HTMLElement>(`[part~="col"][data-day="2026-11-15"]`)!;
  rect(satCol, 100, 100, 100, 1260);
  rect(sunCol, 200, 100, 100, 1260);
  pointer(weekCard(), "pointerdown", 120, 142, 2);
  expect(weekCard().getAttribute("part")).not.toContain("dragging");

  const card1 = weekCard();
  pointer(card1, "pointerdown", 120, 142);
  pointer(document, "pointermove", 121, 143); // under 4px threshold
  expect(card1.getAttribute("part")).not.toContain("dragging");
  pointer(document, "pointermove", 220, 184); // into Sun +42px (+30m)
  expect(card1.getAttribute("part")).toContain("dragging");
  expect(sunCol.getAttribute("part")).toContain("drop");
  // what comes as it is dragged is drawn once it is put down
  $("#list").setAttribute("rev", "~mid-drag");
  await new Promise((r) => setTimeout(r, 10));
  expect(card1.getAttribute("part")).toContain("dragging");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(planRow().getAttribute("data-day")).toBe("2026-11-14");
  expect(planRow().getAttribute("data-start")).toBe("07:30");

  // pointercancel cancels cleanly too
  const cardCancel = weekCard();
  pointer(cardCancel, "pointerdown", 120, 142);
  pointer(document, "pointermove", 220, 184);
  pointer(document, "pointercancel", 220, 184);
  expect(planRow().getAttribute("data-day")).toBe("2026-11-14");

  // Touch drag: quick swipe (>6px before 300ms) cancels without moving; holding >=300ms arms drag.
  pointer(weekCard(), "pointerdown", 120, 142, 0, "touch");
  pointer(document, "pointermove", 120, 160, 0, "touch");
  pointer(document, "pointerup", 120, 160, 0, "touch");
  expect(planRow().getAttribute("data-start")).toBe("07:30");
  jest.useFakeTimers();
  try {
    const holdCard = weekCard();
    pointer(holdCard, "pointerdown", 120, 142, 0, "touch");
    jest.advanceTimersByTime(300);
    expect(holdCard.getAttribute("part")).toContain("dragging");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  } finally {
    jest.useRealTimers();
  }

  // Week drag-to-move: move Fushimi Inari from Sat 07:30 -> Sun 08:00 (+42px at 1.4px/min = +30m)
  const sat2 = cal.shadowRoot!.querySelector<HTMLElement>(`[part~="col"][data-day="2026-11-14"]`)!;
  const sun2 = cal.shadowRoot!.querySelector<HTMLElement>(`[part~="col"][data-day="2026-11-15"]`)!;
  rect(sat2, 100, 100, 100, 1260);
  rect(sun2, 200, 100, 100, 1260);
  const dragCard = weekCard();
  pointer(dragCard, "pointerdown", 120, 142);
  pointer(document, "pointermove", 9999, 9999); // fallback to last day
  pointer(document, "pointermove", 220, 184);
  pointer(document, "pointerup", 220, 184);
  // Click right after drag is suppressed so dropping doesn't navigate to the deck
  const clickAfterDrag = new MouseEvent("click", { bubbles: true, cancelable: true });
  dragCard.querySelector<HTMLAnchorElement>(`[part~="event-link"]`)!.dispatchEvent(clickAfterDrag);
  expect(clickAfterDrag.defaultPrevented).toBe(true);
  await showing(firstKey, "2026-11-15 08:00–09:30 · Fushimi Inari at dawn · Day in Kyoto");

  // the week is where it was, though its first stop is a day on, until the trip is asked for
  expect(heading.textContent).toBe("14 – 20 Nov 2026");

  // Week drag-to-resize: drag bottom handle down +42px (+30m: 90 -> 120)
  const resizeHandle = weekCard().querySelector<HTMLButtonElement>(`[part="resize"]`)!;
  pointer(resizeHandle, "pointerdown", 220, 260);
  pointer(document, "pointermove", 220, 302);
  pointer(document, "pointerup", 220, 302);
  await showing(firstKey, "2026-11-15 08:00–10:00");

  // Keyboard resize on handle: ArrowDown (+15m -> 135), ArrowUp (-15m -> 120), other keys ignored, live clears
  const kbHandle = weekCard().querySelector<HTMLButtonElement>(`[part="resize"]`)!;
  kbHandle.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  kbHandle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  await showing(firstKey, "2026-11-15 08:00–10:15");
  const live = part(cal, "live");
  jest.useFakeTimers();
  try {
    weekCard()
      .querySelector<HTMLButtonElement>(`[part="resize"]`)!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(live.textContent).toBe("Fushimi Inari at dawn is 08:00–10:00");
    jest.advanceTimersByTime(1000);
    expect(live.textContent).toBe("");
  } finally {
    jest.useRealTimers();
  }
  await showing(firstKey, "2026-11-15 08:00–10:00");
  expect(planRow().getAttribute("data-mins")).toBe("120");

  // Navigate weeks and jump back to trip
  press(".next");
  // weeks are from their Mondays, once the trip's first is left
  expect(heading.textContent).toBe("16 – 22 Nov 2026");
  press(".prev");
  expect(heading.textContent).toBe("9 – 15 Nov 2026");
  press(".jump");

  // Switch to Month view, drag pill back from Sun 15 -> Sat 14, navigate months, click day number to return to Week
  press('[data-mode="month"]');
  expect(heading.textContent).toBe("November 2026");
  expect(cal.shadowRoot!.querySelectorAll(`[part~="m-pill"]`).length).toBe(18);
  const satCell = cal.shadowRoot!.querySelector<HTMLElement>(`[part~="m-cell"][data-day="2026-11-14"]`)!;
  const sunCell = cal.shadowRoot!.querySelector<HTMLElement>(`[part~="m-cell"][data-day="2026-11-15"]`)!;
  rect(satCell, 100, 100, 100, 80);
  rect(sunCell, 200, 100, 100, 80);
  const pill = cal.shadowRoot!.querySelector<HTMLElement>(`[part~="m-pill"][data-key="${firstKey}"]`)!;
  // a stop is in one day, and has no end to take to another
  expect(pill.querySelector("button")).toBeNull();
  pointer(pill, "pointerdown", 220, 120);
  pointer(document, "pointermove", 120, 120);
  pointer(document, "pointerup", 120, 120);
  const pillClick = new MouseEvent("click", { bubbles: true, cancelable: true });
  pill.querySelector(`[part="pill-link"]`)!.dispatchEvent(pillClick);
  expect(pillClick.defaultPrevented).toBe(true);
  await until(() => planRow().getAttribute("data-day") === "2026-11-14", "dragged in month grid");

  press(".next");
  expect(heading.textContent).toBe("December 2026");
  press(".prev");
  // a day's number opens its week
  part(cal, "m-num").click();
  expect([heading.textContent, $('#calendar [data-mode="week"]').getAttribute("aria-pressed")]).toEqual([
    "26 Oct – 1 Nov 2026",
    "true",
  ]);
});

test("a stop goes where it is taken: as the page scrolls, by one finger, with or without a time, and back if refused", async () => {
  const cal = $("week-and-month");
  const root = cal.shadowRoot!;
  const list = $<CatboatDoc>("#list");
  const key = all("#list > a-plan")
    .find((el) => el.getAttribute("data-start") === "10:35")!
    .getAttribute("key")!;
  const its = (field: string) => $(`#list > a-plan[key="${key}"]`).getAttribute(`data-${field}`);
  const card = () => root.querySelector<HTMLElement>(`[data-key="${key}"]`)!;
  const time = (el: Element) => el.querySelector(`[part="ev-time"]`)!;
  const day = (iso: string) => root.querySelector<HTMLElement>(`[data-day="${iso}"]`)!;
  const tab = (mode: string) => $(`#calendar [data-mode="${mode}"]`).click();
  const heard = (el: Element, type: string) => !el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
  const placed = (top: number) => {
    rect(day("2026-11-17"), 100, top, 100, 1260);
    rect(day("2026-11-18"), 200, top, 100, 1260);
  };
  $("#calendar .jump").click();

  // the page has gone up by 84px, an hour, under a pointer that is where it was; and another finger takes nothing
  placed(100);
  pointer(card(), "pointerdown", 250, 400);
  pointer(card(), "pointerdown", 250, 400, 0, "touch", 2);
  pointer(document, "pointermove", 250, 700, 0, "touch", 2);
  placed(16);
  document.dispatchEvent(new Event("scroll"));
  expect(time(card()).textContent).toBe("11:30–12:15");
  pointer(document, "pointerup", 250, 400);
  await showing(key, "2026-11-18 11:30");

  // taken to another day, one at 10:35 is at 10:35 there, and one with no time has none
  for (const start of ["10:35", null]) {
    await list.write("a-plan", key, { day: "2026-11-18", start: start ?? "" });
    await showing(key, `2026-11-18 ${start ?? its("name")}`);
    placed(100);
    pointer(card(), "pointerdown", 250, 400);
    pointer(document, "pointermove", 150, 401);
    expect(card().style.translate).toBe("-100px");
    pointer(document, "pointerup", 150, 401);
    await showing(key, `2026-11-17 ${start ?? its("name")}`);
    expect(its("start")).toBe(start);
    expect(part(cal, "live").textContent).toBe(`${its("name")} is on Tue 17 Nov${start ? ` at ${start}` : ""}`);
  }

  // refused, it is drawn where it was, and the page says why
  await list.write("a-plan", key, { start: "09:00" });
  await showing(key, "2026-11-17 09:00");
  const refuse = spyOn(list, "write").mockResolvedValue("not today");
  placed(100);
  const refused = card();
  pointer(refused, "pointerdown", 150, 400);
  pointer(document, "pointerup", 150, 484);
  expect(refused.isConnected && time(refused).textContent).toBe("10:00–10:45");
  await until(() => !refused.isConnected, "drawn again");
  expect(time(card()).textContent).toBe("09:00");
  refuse.mockRestore();

  // a finger that holds a stop scrolls nothing and opens no menu; one that doesn't, does
  // a touch is heard by the calendar itself: Safari asks nothing of its shadow root
  expect([heard(cal, "touchmove"), heard(card(), "contextmenu"), heard(card(), "dragstart")]).toEqual([
    false,
    false,
    true,
  ]);
  const held = card();
  pointer(held, "pointerdown", 150, 400);
  expect([heard(cal, "touchmove"), heard(held, "contextmenu")]).toEqual([true, true]);

  // let go and taken again within a frame, it is looked at once a frame still
  const asks = spyOn(globalThis, "requestAnimationFrame");
  const takesBack = spyOn(globalThis, "cancelAnimationFrame");
  pointer(document, "pointercancel", 150, 400);
  pointer(card(), "pointerdown", 150, 400);
  expect([asks.mock.calls.length, takesBack.mock.calls.length]).toEqual([1, 1]);
  asks.mockRestore();
  takesBack.mockRestore();

  // near an edge, what is past it is brought into sight, a little at each frame
  const across = spyOn(part(cal, "days"), "scrollBy");
  const down = spyOn(window, "scrollBy");
  rect(part(cal, "days"), 0, 0, 1000, 1260);
  pointer(document, "pointermove", 990, window.innerHeight - 10);
  await until(() => across.mock.calls.length > 1, "scrolled");
  expect(across).toHaveBeenLastCalledWith({ left: 8 });
  expect(down).toHaveBeenLastCalledWith({ top: 8 });
  pointer(document, "pointermove", 10, 10);
  across.mockClear();
  await until(() => across.mock.calls.length > 1, "scrolled back");
  expect(across).toHaveBeenLastCalledWith({ left: -8 });
  expect(down).toHaveBeenLastCalledWith({ top: -8 });
  pointer(document, "pointercancel", 10, 10);
  across.mockRestore();
  down.mockRestore();

  // stretched with the keys, its handle has the focus still
  const handle = () => card().querySelector<HTMLElement>(`[part="resize"]`)!;
  const mins = Number(its("mins"));
  handle().focus();
  for (const longer of [15, 30]) {
    root.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await until(() => its("mins") === String(mins + longer), "longer");
    await drawn();
    expect(root.activeElement).toBe(handle());
  }

  // the week shows the hours there are stops in, and the month every day of it: the 30th begins a sixth week
  const hours = () => [...root.querySelectorAll(`[part="hour"]`)].map((el) => el.textContent);
  expect([hours()[0], hours().at(-1)]).toEqual(["07:00", "21:00"]);
  await list.write("a-plan", key, { start: "05:10", mins: 60 });
  await until(() => hours()[0] === "05:00", "earlier");
  await list.write("a-plan", key, { start: "22:30", mins: 180 });
  await until(() => hours().at(-1) === "23:00", "later");
  tab("month");
  expect(root.querySelectorAll(`[part~="m-cell"]`).length).toBe(42);
  expect(day("2026-11-30").getAttribute("part")).toBe("m-cell");
  expect(root.querySelectorAll(`[data-key="${key}"]`).length).toBe(1);
  tab("week");
  await list.write("a-plan", key, { day: "2026-11-18", start: "10:35", mins });
});
