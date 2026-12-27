// Shared-member Calendar page test in happy-dom: Sam opens `#/event/<id>` on a view-only shared calendar,
// sees `can edit` and `view only` badges on `a-calendar`, cannot edit or delete read-only events,
// and `the-event` falls back to its own `calendar_name` when `#cals` is not yet populated.
import { afterAll, beforeAll, expect, test } from "bun:test";

import type { TheEvent } from "../../examples/calendar/components/the-event.ts";
import { calendar } from "../../examples/calendar/server.ts";
import { browser, drawn, enter, leave, part, until } from "../dom.ts";

const app = calendar(":memory:", 0, "root-tok");
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const all = <T extends HTMLElement = HTMLElement>(q: string) => [...document.querySelectorAll<T>(q)];

let viewEventId = 0;

beforeAll(async () => {
  await app.s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  await app.s.write(1, { doc: "calendars", kind: "a-share", fields: { calendar: 2, name: "Sam", role: "edit" } });
  await app.s.write(1, { doc: "calendars", kind: "a-share", fields: { calendar: 3, name: "Sam", role: "view" } });
  const samPath = (await app.s.read(1, "members")).find((t) => t.kind === "a-member" && t.fields?.name === "Sam")!
    .fields!.path as string;
  const samToken = samPath.split("/").pop()!;
  viewEventId = app.db.query<{ id: number }, []>(`select min(id) id from event where calendar = 3`).get()!.id;

  enter(`http://localhost:${app.server.port}/`);
  const html = await Bun.file(new URL("../../examples/calendar/index.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(html.indexOf(">", html.indexOf("<body")) + 1, html.indexOf("<script"));
  browser.link = samToken;
  location.hash = `#/event/${viewEventId}`;
  await import("../../examples/calendar/page.ts");
  await until(
    () => $("#ev > the-event")?.getAttribute("key") === String(viewEventId) && all("#cals > a-calendar").length === 2,
    "shared calendars and event loaded for Sam",
  );
  await drawn();
});

afterAll(async () => {
  await leave();
  await app.server.stop(true);
  app.db.close();
});

test("shared member sees view-only/can-edit calendar badges and disabled controls on read-only event", () => {
  const cals = all("#cals > a-calendar");
  const work = cals.find((el) => el.getAttribute("data-name") === "Work")!;
  const releases = cals.find((el) => el.getAttribute("data-name") === "Releases")!;
  expect(part(work, "meta").textContent).toContain("can edit");
  expect(part(releases, "meta").textContent).toContain("view only");
  expect(part(work, "drop").hidden).toBe(true);
  expect(part<HTMLSelectElement>(work, "colour").disabled).toBe(true);

  const ev = $<TheEvent>("#ev > the-event");
  expect($("#window-pane").hidden).toBe(false);
  expect($("#win").getAttribute("doc")).toStartWith("window/");
  expect(part<HTMLInputElement>(ev, "title").disabled).toBe(true);
  expect(part<HTMLSelectElement>(ev, "calendar").disabled).toBe(true);
  expect(part<HTMLButtonElement>(ev, "action").disabled).toBe(true);
  expect(part(ev, "drop").hidden).toBe(true);

  // When `#cals` has not yet populated, `the-event` keeps its own calendar label as the option.
  const calsDoc = $("#cals");
  calsDoc.id = "cals-away";
  try {
    ev.render();
    expect(part<HTMLSelectElement>(ev, "calendar").options[0]?.textContent).toBe("Releases");
  } finally {
    calsDoc.id = "cals";
  }
});
