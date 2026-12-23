// Calendar page in happy-dom against the real server: per-tab window creation, Month/Week/Agenda switching,
// Prev/Today/Next navigation, calendar and search filters, agenda keyset cursor paging (Next/Previous),
// creating an event, editing across Jan 31 -> Feb 1, deleting via <dialog>, and calendar/share management.
import { afterAll, beforeAll, expect, jest, setSystemTime, test } from "bun:test";

import {
  addDays,
  diffDays,
  fromMinutes,
  hourLabel,
  isMultiDay,
  packDay,
  packWeekSpans,
  resizeEventEnd,
  resizeEventEndDay,
  shiftEvent,
  shiftEventByDays,
  toMinutes,
} from "../../examples/calendar/components/format.ts";
import { calendar } from "../../examples/calendar/server.ts";
import { browser, drawn, enter, leave, part, until } from "../dom.ts";

// its events are laid about the day it is first started, and the page opens there
setSystemTime(new Date("2027-01-15T12:00:00"));
const app = calendar(":memory:", 0, "root-tok");
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const all = <T extends HTMLElement = HTMLElement>(q: string) => [...document.querySelectorAll<T>(q)];

function submit(form: HTMLFormElement) {
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

function setVal(el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) {
  el.value = value;
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

beforeAll(async () => {
  app.s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  enter(`http://localhost:${app.server.port}/`);
  const html = await Bun.file(new URL("../../examples/calendar/index.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(html.indexOf(">", html.indexOf("<body")) + 1, html.indexOf("<script"));
  browser.link = "root-tok";
  await import("../../examples/calendar/page.ts");
  await until(
    () =>
      $("#win > the-window") &&
      all("#cals > a-calendar").length === 3 &&
      all("#win > an-event").length > 50 &&
      $("#grid").shadowRoot?.querySelector(`[part~="m-pill"]`),
    "calendar initial window loaded",
  );
  await drawn();
});

afterAll(async () => {
  setSystemTime();
  await leave();
  await app.server.stop(true);
  app.db.close();
});

function pointer(
  target: EventTarget,
  type: string,
  clientX: number,
  clientY: number,
  button = 0,
  pointerType = "mouse",
) {
  const ev = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent;
  Object.defineProperties(ev, {
    button: { value: button },
    clientX: { value: clientX },
    clientY: { value: clientY },
    pointerType: { value: pointerType },
  });
  target.dispatchEvent(ev);
}

function rect(el: Element, left: number, top: number, width: number, height: number) {
  el.getBoundingClientRect = () => ({
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({}),
  });
}

test("month grid, week time grid, navigation, search/calendar filter, and agenda keyset paging", async () => {
  const win = () => $("#win > the-window");
  const grid = $("#grid");
  expect(part(win(), "heading").textContent).toBe("January 2027");
  const monthCells = grid.shadowRoot!.querySelectorAll(`[part~="m-cell"]`);
  expect(monthCells.length).toBeGreaterThanOrEqual(35);
  expect(grid.shadowRoot!.querySelectorAll(`[part~="m-pill"]`).length).toBeGreaterThan(50);

  // Switch to Week time grid and navigate Next / Prev / Today.
  const modeBtns = all<HTMLButtonElement>(".tabs > button");
  expect(modeBtns.map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
  modeBtns[1]!.click();
  await until(() => win().getAttribute("data-mode") === "week", "week mode");
  await drawn();
  expect(grid.shadowRoot!.querySelectorAll(`[part~="col"]`).length).toBe(7);
  expect(grid.shadowRoot!.querySelectorAll(`[part~="event"]`).length).toBeGreaterThan(10);
  // Week spanning strip renders Mum to stay (Wed–Fri Jan 13–15).
  expect(grid.shadowRoot!.querySelector(`[part~="allday-row"]`)?.textContent).toContain("Mum to stay");

  part(win(), "next").click();
  await until(() => win().getAttribute("data-anchor") === "2027-01-22", "next week");
  part(win(), "prev").click();
  await until(() => win().getAttribute("data-anchor") === "2027-01-15", "prev week");

  // The view it is on, Today when it is there, the same words looked for: nothing is written.
  const written: Event[] = [];
  const hear = (e: Event) => void written.push(e);
  document.addEventListener("write", hear);
  modeBtns[1]!.click();
  part(win(), "jump").click();
  part(win(), "search").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  expect(written).toEqual([]);
  part(win(), "next").click();
  expect(written.length).toBe(1);
  document.removeEventListener("write", hear);
  await until(() => win().getAttribute("data-anchor") === "2027-01-22", "next week again");
  part(win(), "jump").click();
  await until(() => win().getAttribute("data-anchor") === "2027-01-15", "today");
  await drawn();

  // Month navigation crosses into February 2027 and back.
  modeBtns[0]!.click();
  await until(() => win().getAttribute("data-mode") === "month", "month mode");
  part(win(), "next").click();
  await until(() => win().getAttribute("data-anchor")?.startsWith("2027-02") === true, "february month");
  part(win(), "prev").click();
  await until(() => win().getAttribute("data-anchor")?.startsWith("2027-01") === true, "january month");

  // Filter by calendar and search query.
  const choose = (id: string) =>
    win().shadowRoot!.querySelector<HTMLButtonElement>(`[part~="choice"][data-calendar="${id}"]`)!.click();
  expect(part(win(), "words").textContent).toBe("Calendars");
  choose("2");
  await until(() => win().getAttribute("data-calendar") === "2", "calendar filter Work");
  await until(() => part(win(), "words").textContent === "Work", "the button says which");
  expect(part(win(), "chosen").textContent).toBe("Work");
  // a press leaves the control before it, which draws again: what is pressed is still there to be clicked
  const pressed = part(win(), "chosen");
  part(win(), "shown").dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  await drawn();
  expect(part(win(), "chosen")).toBe(pressed);
  const qInput = part<HTMLInputElement>(win(), "q");
  qInput.value = "sync";
  submit(part<HTMLFormElement>(win(), "search"));
  await until(() => win().getAttribute("data-q") === "sync", "search sync");
  await until(
    () => all("#win > an-event").every((el) => (el.getAttribute("data-title") ?? "").includes("sync")),
    "filtered",
  );
  await until(() => part(win(), "words").textContent === "Work “sync”", "and what is looked for");
  choose("");
  await until(() => !win().getAttribute("data-calendar"), "clear calendar filter");
  qInput.value = "syn";
  qInput.dispatchEvent(new Event("input"));
  expect(win().getAttribute("data-q")).toBe("sync");
  qInput.value = "";
  qInput.dispatchEvent(new Event("input"));
  await until(() => !win().getAttribute("data-q"), "clear search");

  // Switch to Agenda and page forward/backward with keyset cursor state.
  modeBtns[2]!.click();
  await until(
    () => win().getAttribute("data-mode") === "agenda" && grid.hidden && all("#win > an-event").length === 25,
    "agenda mode",
  );
  await drawn();
  expect(grid.hidden).toBe(true);
  expect(part(win(), "cursor").textContent).toBe("First page");
  expect(part<HTMLButtonElement>(win(), "page-prev").disabled).toBe(true);
  const firstIds = all("#win > an-event").map((el) => el.getAttribute("key"));
  expect(firstIds.length).toBe(25);

  part(win(), "page-next").click();
  await until(() => Boolean(win().getAttribute("data-cursor_starts")), "page 2 cursor");
  await until(() => all("#win > an-event")[0]?.getAttribute("key") !== firstIds[0], "page 2 events");
  await drawn();
  expect(part(win(), "cursor").textContent).toStartWith("After ");
  expect(part<HTMLButtonElement>(win(), "page-prev").disabled).toBe(false);

  part(win(), "page-prev").click();
  await until(() => !win().getAttribute("data-cursor_starts"), "back to page 1");
  await until(() => all("#win > an-event")[0]?.getAttribute("key") === firstIds[0], "page 1 events restored");
});

test("adding via quick-create dialog, drag-to-move, week resize, editing, deleting, and managing calendars & shares", async () => {
  // Pure timed layout helper checks.
  expect(hourLabel(9)).toBe("09:00");
  expect(toMinutes("2027-01-15T09:30")).toBe(570);
  expect(fromMinutes("2027-01-15", 1500)).toBe("2027-01-15T23:59");
  expect(shiftEvent("2027-01-15T09:00", "2027-01-15T10:30", "2027-01-16")).toEqual({
    starts: "2027-01-16T09:00",
    ends: "2027-01-16T10:30",
  });
  expect(shiftEvent("2027-01-15T22:00", "2027-01-16T02:00", "2027-01-17", 23 * 60 + 30)).toEqual({
    starts: "2027-01-17T22:59",
    ends: "2027-01-17T23:59",
  });
  expect(resizeEventEnd("2027-01-15T09:00", 545)).toEqual({ starts: "2027-01-15T09:00", ends: "2027-01-15T09:15" });
  expect(addDays("2027-01-31", 2)).toBe("2027-02-02");
  expect(diffDays("2027-01-29", "2027-02-02")).toBe(4);
  expect(isMultiDay("2027-01-29T09:00", "2027-02-02T17:00")).toBe(true);
  expect(shiftEventByDays("2027-01-29T09:00", "2027-02-02T17:00", 2)).toEqual({
    starts: "2027-01-31T09:00",
    ends: "2027-02-04T17:00",
  });
  expect(resizeEventEndDay("2027-01-29T15:00", "2027-02-02T10:00", "2027-01-28")).toEqual({
    starts: "2027-01-29T15:00",
    ends: "2027-01-29T16:00",
  });
  expect(resizeEventEndDay("2027-01-29T09:00", "2027-01-29T10:00", "2027-01-31")).toEqual({
    starts: "2027-01-29T09:00",
    ends: "2027-01-31T10:00",
  });
  const mk = (s: string, e: string) => {
    const el = document.createElement("span");
    el.setAttribute("data-starts", s);
    el.setAttribute("data-ends", e);
    return el;
  };
  const packed = packDay([
    mk("2027-01-15T09:00", "2027-01-15T10:00"),
    mk("2027-01-15T09:30", "2027-01-15T10:30"),
    mk("2027-01-15T12:00", "2027-01-16T01:00"),
  ]);
  expect(packed.map((p) => [p.col, p.cols])).toEqual([
    [0, 2],
    [1, 2],
    [0, 1],
  ]);
  const spans = packWeekSpans("2027-01-25", [
    mk("2027-01-24T09:00", "2027-01-26T17:00"),
    mk("2027-01-26T09:00", "2027-02-02T17:00"),
    mk("2027-01-26T10:00", "2027-01-26T11:00"),
    mk("2027-01-20T09:00", "2027-01-21T10:00"),
  ]);
  expect(spans.map((s) => [s.startCol, s.endCol, s.contLeft, s.contRight, s.lane])).toEqual([
    [1, 2, true, false, 0],
    [2, 7, false, true, 1],
    [2, 2, false, false, 2],
  ]);

  // Switch back to Month view (anchor on 2027-01-15) so 2027-01-31 is in the window.
  const win = () => $("#win > the-window");
  const grid = $("#grid");
  $(`.tabs > [data-mode="month"]`).click();
  await until(
    () =>
      win().getAttribute("data-mode") === "month" &&
      !grid.hidden &&
      Boolean(grid.shadowRoot!.querySelector('[data-day="2027-01-31"]')),
    "back to month mode",
  );
  await drawn();

  // Open quick-create dialog via `+ New event` button and Cancel, then via clicking an empty month cell.
  const dialog = $<HTMLDialogElement>("#new-event-dialog");
  $("#new-event-btn").click();
  expect(dialog.open).toBe(true);
  $("#new-event-cancel").click();
  expect(dialog.open).toBe(false);

  const jan31Cell = grid.shadowRoot!.querySelector<HTMLElement>(`[data-day="2027-01-31"]`)!;
  jan31Cell.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(dialog.open).toBe(true);
  const form = $<HTMLFormElement>("#add-event");
  setVal(form.querySelector<HTMLSelectElement>('select[name="calendar"]')!, "2");
  form.querySelector<HTMLInputElement>('input[name="title"]')!.value = "Launch prep";
  form.querySelector<HTMLInputElement>('input[name="starts"]')!.value = "2027-01-31T15:00";
  form.querySelector<HTMLInputElement>('input[name="location"]')!.value = "HQ";
  // refused, the form says why, and the page's foot doesn't as well
  form.querySelector<HTMLInputElement>('input[name="ends"]')!.value = "2027-01-31T14:00";
  submit(form);
  const why = form.querySelector(".why")!;
  await until(() => why.textContent === "an event can't end before it starts", "refused, in the form");
  expect([dialog.open, $("#no").textContent]).toEqual([true, ""]);
  form.querySelector<HTMLInputElement>('input[name="ends"]')!.value = "2027-01-31T16:00";
  submit(form);
  await until(
    () => all("#win > an-event").some((el) => el.getAttribute("data-title") === "Launch prep"),
    "new event added",
  );
  await until(() => !dialog.open, "dialog closed after add");
  expect(why.textContent).toBe("");
  await drawn();
  const row = all("#win > an-event").find((el) => el.getAttribute("data-title") === "Launch prep")!;
  const eventId = row.getAttribute("key")!;

  // Month drag-to-move: click on chip ignores click when dragged, cancels cleanly, and moves across days on drop.
  const freezeRow = all("#win > an-event").find((el) => el.getAttribute("data-title") === "Month-end freeze")!;
  const freezeBar = grid.shadowRoot!.querySelector<HTMLElement>(
    `[part~="m-pill"][data-key="${freezeRow.getAttribute("key")}"]`,
  )!;
  expect(freezeBar.style.gridColumn).toBe("5 / 8");
  expect(freezeBar.getAttribute("part")).toContain("cont-right");
  // Valid HTML: resize buttons are siblings of <a>, never nested inside <a>.
  expect(grid.shadowRoot!.querySelector("a button")).toBeNull();

  const chip = grid.shadowRoot!.querySelector<HTMLElement>(`[part~="m-pill"][data-key="${eventId}"]`)!;
  const jan30Cell = grid.shadowRoot!.querySelector<HTMLElement>(`[data-day="2027-01-30"]`)!;
  const jan29Cell = grid.shadowRoot!.querySelector<HTMLElement>(`[data-day="2027-01-29"]`)!;
  rect(jan30Cell, 200, 100, 100, 80);
  rect(jan29Cell, 100, 100, 100, 80);
  // Pressing Escape cancels an active drag without writing; live mutations wait until the drag finishes.
  pointer(chip, "pointerdown", 220, 110);
  pointer(document, "pointermove", 120, 120);
  expect(chip.getAttribute("part")).toContain("dragging");
  $("#win").setAttribute("data-mid-drag", "1");
  await drawn();
  expect(chip.getAttribute("part")).toContain("dragging");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  $("#win").removeAttribute("data-mid-drag");
  expect(chip.getAttribute("part")).not.toContain("dragging");
  expect(row.getAttribute("data-starts")).toBe("2027-01-31T15:00");
  // Browser pointercancel (e.g. OS gesture interruption) also cancels drag cleanly without writing.
  pointer(chip, "pointerdown", 220, 110);
  pointer(document, "pointermove", 120, 120);
  expect(chip.getAttribute("part")).toContain("dragging");
  pointer(document, "pointercancel", 120, 120);
  expect(row.getAttribute("data-starts")).toBe("2027-01-31T15:00");

  // Touch drag waits for long-press so quick swipes scroll freely without moving events.
  const freshChip = grid.shadowRoot!.querySelector<HTMLElement>(`[part~="m-pill"][data-key="${eventId}"]`)!;
  pointer(freshChip, "pointerdown", 220, 110, 0, "touch");
  pointer(document, "pointermove", 220, 130, 0, "touch"); // > 6px before hold cancels pending drag
  pointer(document, "pointerup", 220, 130, 0, "touch");
  expect(row.getAttribute("data-starts")).toBe("2027-01-31T15:00");
  // Holding touch past 300ms arms drag.
  jest.useFakeTimers();
  try {
    const holdChip = grid.shadowRoot!.querySelector<HTMLElement>(`[part~="m-pill"][data-key="${eventId}"]`)!;
    pointer(holdChip, "pointerdown", 220, 110, 0, "touch");
    jest.advanceTimersByTime(300);
    expect(holdChip.getAttribute("part")?.includes("dragging")).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(row.getAttribute("data-starts")).toBe("2027-01-31T15:00");
  } finally {
    jest.useRealTimers();
  }

  // Move Launch prep from Jan 31 -> Jan 29.
  const chip2 = grid.shadowRoot!.querySelector<HTMLElement>(`[part~="m-pill"][data-key="${eventId}"]`)!;
  rect(grid.shadowRoot!.querySelector<HTMLElement>(`[data-day="2027-01-29"]`)!, 100, 100, 100, 80);
  rect(grid.shadowRoot!.querySelector<HTMLElement>(`[data-day="2027-01-30"]`)!, 200, 100, 100, 80);
  rect(grid.shadowRoot!.querySelector<HTMLElement>(`[data-day="2027-01-31"]`)!, 300, 100, 100, 80);
  pointer(chip2, "pointerdown", 310, 110);
  pointer(document, "pointermove", 311, 111); // under 4px threshold
  pointer(document, "pointermove", 120, 120); // over Jan 29 (-2 days)
  pointer(document, "pointerup", 120, 120);
  // it is where it was put, until its doc says so
  expect(chip2.style.translate).toBe("-190px 10px");
  expect(chip2.isConnected).toBe(true);
  // Suppressed click right after drag does not navigate.
  const linkAfterDrag = chip2.querySelector<HTMLAnchorElement>(`[part="pill-link"]`)!;
  const clickAfterDrag = new MouseEvent("click", { bubbles: true, cancelable: true });
  linkAfterDrag.dispatchEvent(clickAfterDrag);
  expect(clickAfterDrag.defaultPrevented).toBe(true);
  await until(() => row.getAttribute("data-starts") === "2027-01-29T15:00", "dragged in month grid");
  await drawn();

  // Stretch single-day chip across Jan 29 -> Jan 31 with right-edge resize-end handle (pointer + ArrowLeft).
  const stretchChip = grid.shadowRoot!.querySelector<HTMLElement>(`[part~="m-pill"][data-key="${eventId}"]`)!;
  rect(grid.shadowRoot!.querySelector<HTMLElement>(`[data-day="2027-01-29"]`)!, 100, 100, 100, 80);
  rect(grid.shadowRoot!.querySelector<HTMLElement>(`[data-day="2027-01-31"]`)!, 300, 100, 100, 80);
  const endHandle = stretchChip.querySelector<HTMLButtonElement>(`[part="resize-end"]`)!;
  pointer(endHandle, "pointerdown", 195, 120);
  pointer(document, "pointermove", 350, 120);
  pointer(document, "pointerup", 350, 120);
  await until(() => row.getAttribute("data-ends") === "2027-01-31T16:00", "stretched end day by pointer");
  await drawn();

  const endKeys = grid.shadowRoot!.querySelector<HTMLButtonElement>(
    `[part~="m-pill"][data-key="${eventId}"] [part="resize-end"]`,
  )!;
  endKeys.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  await until(() => row.getAttribute("data-ends") === "2027-01-30T16:00", "shrunk end day by ArrowLeft");
  await drawn();
  const shrinkBack = grid.shadowRoot!.querySelector<HTMLButtonElement>(
    `[part~="m-pill"][data-key="${eventId}"] [part="resize-end"]`,
  )!;
  shrinkBack.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  await until(() => row.getAttribute("data-ends") === "2027-01-29T16:00", "back to single day");
  await drawn();

  // Navigate to Week containing 2027-01-29, click an empty slot, drag block down 1 hour, and resize via handle + keys.
  $(`.tabs > [data-mode="week"]`).click();
  await until(() => win().getAttribute("data-mode") === "week", "week mode for drag/resize");
  part(win(), "next").click();
  await until(() => win().getAttribute("data-anchor") === "2027-01-22", "week Jan 18-24");
  part(win(), "next").click();
  await until(() => win().getAttribute("data-anchor") === "2027-01-29", "week Jan 25-31");
  await until(() => grid.shadowRoot!.querySelector(`[part~="event"][data-key="${eventId}"]`), "block rendered");
  await drawn();

  const lane29 = grid.shadowRoot!.querySelector<HTMLElement>(`[part~="col"][data-day="2027-01-29"]`)!;
  const lane30 = grid.shadowRoot!.querySelector<HTMLElement>(`[part~="col"][data-day="2027-01-30"]`)!;
  rect(lane29, 100, 0, 100, 1260);
  rect(lane30, 200, 0, 100, 1260);
  lane29.dispatchEvent(new MouseEvent("click", { bubbles: true, clientY: 168 }));
  expect(dialog.open).toBe(true);
  expect(form.querySelector<HTMLInputElement>('input[name="starts"]')!.value).toBe("2027-01-29T09:00");
  $("#new-event-cancel").click();

  const evRow = () => $(`#win > an-event[key="${eventId}"]`);
  const block = grid.shadowRoot!.querySelector<HTMLElement>(`[part~="event"][data-key="${eventId}"]`)!;
  // Week multi-day strip exposes `[data-day]` columns so horizontal dragging inside it targets real days.
  expect(grid.shadowRoot!.querySelectorAll(`[part="allday-day"]`).length).toBe(7);
  expect(grid.shadowRoot!.querySelector("a button")).toBeNull();
  // Drag outside any lane hits fallback day, then vertically +84px (+1h) and horizontally into Jan 30.
  pointer(block, "pointerdown", 120, 100);
  pointer(document, "pointermove", 9999, 9999);
  pointer(document, "pointermove", 220, 184);
  pointer(document, "pointerup", 220, 184);
  await until(() => evRow()?.getAttribute("data-starts") === "2027-01-30T16:00", "dragged in week grid");
  await drawn();

  const movedBlock = grid.shadowRoot!.querySelector<HTMLElement>(`[part~="event"][data-key="${eventId}"]`)!;
  const handle = movedBlock.querySelector<HTMLButtonElement>(`[part="resize"]`)!;
  pointer(handle, "pointerdown", 220, 200);
  pointer(document, "pointermove", 220, 242); // +30 min
  pointer(document, "pointerup", 220, 242);
  await until(() => evRow()?.getAttribute("data-ends") === "2027-01-30T17:30", "resized by pointer");
  await drawn();

  const resizedHandle = grid.shadowRoot!.querySelector<HTMLButtonElement>(
    `[part~="event"][data-key="${eventId}"] [part="resize"]`,
  )!;
  resizedHandle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  await until(() => evRow()?.getAttribute("data-ends") === "2027-01-30T17:45", "resized by ArrowDown");
  await drawn();
  const downHandle = grid.shadowRoot!.querySelector<HTMLButtonElement>(
    `[part~="event"][data-key="${eventId}"] [part="resize"]`,
  )!;
  const live = grid.shadowRoot!.querySelector(`[part="live"]`)!;
  jest.useFakeTimers();
  try {
    downHandle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(live.textContent).toContain("Resized Launch prep");
    jest.advanceTimersByTime(1000);
    expect(live.textContent).toBe("");
  } finally {
    jest.useRealTimers();
  }
  await until(() => evRow()?.getAttribute("data-ends") === "2027-01-30T17:30", "resized by ArrowUp");

  // Open event side panel / bottom sheet `#/event/<id>`: calendar stays visible beside it.
  location.hash = `#/event/${eventId}`;
  window.dispatchEvent(new Event("hashchange"));
  await until(() => $("#ev > the-event")?.getAttribute("key") === eventId, "event detail loaded");
  await drawn();
  expect($("#window-pane").hidden).toBe(false);
  expect($("#event-pane").hidden).toBe(false);
  expect($("#event-backdrop").hidden).toBe(false);
  const ev = $("#ev > the-event");
  // Pressing Escape closes the panel, and clicking the backdrop also closes it (ignored while delete confirm is open).
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await until(() => $("#event-pane").hidden && document.body.dataset.route === "window", "Escape closed panel");
  location.hash = `#/event/${eventId}`;
  window.dispatchEvent(new Event("hashchange"));
  await until(() => !$("#event-pane").hidden, "panel reopened");
  $("#event-backdrop").click();
  await until(() => $("#event-pane").hidden && document.body.dataset.route === "window", "backdrop closed panel");
  location.hash = `#/event/${eventId}`;
  window.dispatchEvent(new Event("hashchange"));
  await until(() => !$("#event-pane").hidden, "panel reopened for edit");

  const evForm = part<HTMLFormElement>(ev, "form");
  evForm.querySelector<HTMLInputElement>('input[name="title"]')!.value = "Launch prep (moved)";
  evForm.querySelector<HTMLInputElement>('input[name="starts"]')!.value = "2027-02-01T15:00";
  evForm.querySelector<HTMLInputElement>('input[name="ends"]')!.value = "2027-02-01T16:00";
  evForm.querySelector<HTMLInputElement>('input[name="location"]')!.value = "Remote";
  evForm.querySelector<HTMLTextAreaElement>('textarea[name="notes"]')!.value = "Moved cleanly";
  submit(evForm);
  await until(() => ev.getAttribute("data-title") === "Launch prep (moved)", "event updated");

  // Opening delete <dialog> guards Escape so dismissing the dialog doesn't close the panel underneath.
  part(ev, "drop").click();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect($("#event-pane").hidden).toBe(false);
  part(ev, "sure").click();
  await until(() => !$("#ev > the-event"), "event deleted");

  // Open `#/calendars`, add a calendar, rename/recolour it, share with Sam, toggle role, remove share, delete calendar.
  location.hash = "#/calendars";
  window.dispatchEvent(new Event("hashchange"));
  await until(() => !$("#calendars-pane").hidden, "calendars pane visible");
  const addCal = $<HTMLFormElement>("#add-calendar");
  addCal.querySelector<HTMLInputElement>('input[name="name"]')!.value = "Trips";
  setVal(addCal.querySelector<HTMLSelectElement>('select[name="colour"]')!, "4");
  submit(addCal);
  await until(() => all("#cals > a-calendar").some((el) => el.getAttribute("data-name") === "Trips"), "Trips added");
  const trips = all("#cals > a-calendar").find((el) => el.getAttribute("data-name") === "Trips")!;
  const tripsId = trips.getAttribute("key")!;
  setVal(part<HTMLSelectElement>(trips, "colour"), "6");
  await until(() => trips.getAttribute("data-colour") === "6", "Trips recoloured");
  const nameInput = part<HTMLInputElement>(trips, "name");
  nameInput.value = "Road trips";
  nameInput.dispatchEvent(new Event("change", { bubbles: true }));
  await until(() => trips.getAttribute("data-name") === "Road trips", "Trips renamed");

  const addShare = $<HTMLFormElement>("#add-share");
  setVal(addShare.querySelector<HTMLSelectElement>('select[name="calendar"]')!, tripsId);
  addShare.querySelector<HTMLInputElement>('input[name="name"]')!.value = "Sam";
  setVal(addShare.querySelector<HTMLSelectElement>('select[name="role"]')!, "view");
  submit(addShare);
  await until(() => all("#cals > a-share").length === 1, "share created");
  await until(() => trips.getAttribute("data-shared_count") === "1", "shared count updated");
  expect(part(trips, "meta").textContent).toContain("Shared with 1");
  const share = all("#cals > a-share")[0]!;
  setVal(part<HTMLSelectElement>(share, "role"), "edit");
  await until(() => share.getAttribute("data-role") === "edit", "share updated");
  part(share, "drop").click();
  await until(() => all("#cals > a-share").length === 0, "share removed");

  part(trips, "drop").click();
  part(trips, "sure").click();
  await until(() => !all("#cals > a-calendar").some((el) => el.getAttribute("key") === tripsId), "Trips deleted");

  // The bar's ways to go lead back from the calendars, where none of them is marked, to the days as a month.
  const pressed = () => all(`.tabs > [aria-pressed="true"]`).map((b) => b.dataset.mode);
  expect(pressed()).toEqual([]);
  $(`.tabs > [data-mode="month"]`).click();
  window.dispatchEvent(new Event("hashchange"));
  await until(() => !$("#window-pane").hidden && pressed()[0] === "month", "back to the month");
});
