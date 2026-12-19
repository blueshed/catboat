// Japan staff page in happy-dom against the real server: Deck, Timeline and Map views over one `<catboat-doc>`,
// map pins & zoom/fit controls, QR pocket dialog, inline card editing, photo uploads, and calendar route.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import type { JapanMap } from "../../examples/japan/components/japan-map.ts";
import { japan } from "../../examples/japan/server.ts";
import { browser, enter, leave, part, until } from "../dom.ts";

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
  expect(firstCard.style.getPropertyValue("--start")).toBe("90"); // 07:30 - 06:00 = 90 mins
  expect(firstCard.style.getPropertyValue("--span")).toBe("90");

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
  const map = $<JapanMap>("#map");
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

  tabs[0]!.click();
  expect($("#open").dataset.view).toBe("deck");
});

test("adding a deck, adding/editing/swapping/ticking/uploading photo/removing a card, and deleting a deck", async () => {
  // Add deck (empty name ignored first)
  const deckForm = $<HTMLFormElement>("#add-deck");
  deckForm.dispatchEvent(new Event("submit", { cancelable: true }));
  $<HTMLInputElement>(`#add-deck input[name="name"]`).value = "Day in Uji";
  $<HTMLInputElement>(`#add-deck input[name="place"]`).value = "Uji";
  $<HTMLInputElement>(`#add-deck input[name="day"]`).value = "2026-11-15";
  deckForm.dispatchEvent(new Event("submit", { cancelable: true }));
  await until(() => all("#list > a-deck").length === 4, "Uji deck added");
  const uji = all("#list > a-deck").find((d) => d.getAttribute("data-name") === "Day in Uji")!;
  const ujiKey = uji.getAttribute("key")!;

  location.hash = `#/deck/${ujiKey}`;
  await until(() => $(`#here > the-deck[key="${ujiKey}"]`), "Uji deck opened");
  // Empty deck shows map empty state
  expect(part($("#map"), "empty").hidden).toBe(false);

  // Add a card (empty name ignored first)
  const cardForm = $<HTMLFormElement>("#add-card");
  cardForm.dispatchEvent(new Event("submit", { cancelable: true }));
  $<HTMLInputElement>(`#add-card input[name="name"]`).value = "Byodo-in";
  $<HTMLSelectElement>(`#add-card select[name="mode"]`).value = "see";
  $<HTMLInputElement>(`#add-card input[name="start"]`).value = "10:00";
  $<HTMLInputElement>(`#add-card input[name="mins"]`).value = "60";
  $<HTMLInputElement>(`#add-card input[name="area"]`).value = "Uji River";
  $<HTMLInputElement>(`#add-card input[name="lat"]`).value = "34.8893";
  $<HTMLInputElement>(`#add-card input[name="lng"]`).value = "135.8077";
  cardForm.dispatchEvent(new Event("submit", { cancelable: true }));
  await until(() => $("#here > a-card"), "Byodo-in card added");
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
  part(card, "cancel").click();
  expect(part(card, "editor").hidden).toBe(true);
  part(card, "toggle-edit").click();
  part<HTMLTextAreaElement>(card, "f-notes").value = "Phoenix Hall on the 10-yen coin.";
  part<HTMLInputElement>(card, "f-photo").value = "https://example.com/byodoin.jpg";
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

test("calendar route renders a spatial Week time-grid and Month grid over all planned stops", async () => {
  location.hash = "#/calendar";
  await until(() => all("#list > a-plan").length === 18, "all 18 planned stops in calendar");
  const first = all("#list > a-plan")[0]!;
  expect(part(first, "day").textContent).toBe("Sat 14 Nov");
  expect(part(first, "words").textContent).toBe("Fushimi Inari at dawn");
  expect(part<HTMLAnchorElement>(first, "open").hash).toBe("#/deck/1");

  const cal = $("#calendar");
  const events = [...cal.shadowRoot!.querySelectorAll<HTMLAnchorElement>(`[part~="event"]`)];
  expect(events.length).toBe(18);
  expect(events[0]!.hash).toBe("#/deck/1");
  expect(part(cal, "heading").textContent).toContain("Nov 2026");

  // Navigate weeks and jump back to trip
  part(cal, "next").click();
  part(cal, "prev").click();
  part(cal, "jump").click();

  // Switch to Month view, navigate months, and click a day number to jump back to Week view
  const tabs = [...cal.shadowRoot!.querySelectorAll<HTMLButtonElement>(`[part~="tab"]`)];
  tabs[1]!.click();
  expect(part(cal, "month").hidden).toBe(false);
  expect(cal.shadowRoot!.querySelectorAll(`[part~="m-pill"]`).length).toBe(18);
  part(cal, "next").click();
  part(cal, "prev").click();
  cal.shadowRoot!.querySelector<HTMLButtonElement>(`[part~="m-num"]`)!.click();
  expect(part(cal, "week").hidden).toBe(false);
});
