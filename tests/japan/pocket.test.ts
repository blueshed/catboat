// Carried pocket deck (`/deck?link=…`) in happy-dom against the real server: read-only Deck / Timeline / Map views
// with no sign-in required.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import type { JapanMap } from "../../examples/japan/components/japan-map.ts";
import { japan } from "../../examples/japan/server.ts";
import { enter, leave, part, until } from "../dom.ts";

const dir = `${tmpdir()}/catboat-japan-pocket-${process.pid}`;
const { db, server } = japan(":memory:", 0, "foo", undefined, folder(dir));
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const all = <T extends HTMLElement = HTMLElement>(q: string) => [...document.querySelectorAll<T>(q)];

beforeAll(async () => {
  const { token } = db.query<{ token: string }, []>(`select decrypt(token) token from deck where id = 3`).get()!;
  enter(`http://localhost:${server.port}/deck?link=${token}`);
  const html = await Bun.file(new URL("../../examples/japan/deck.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(html.indexOf(">", html.indexOf("<body")) + 1, html.indexOf("<script"));
  $("#here").setAttribute("carried", "");
  await import("../../examples/japan/deck.ts");
  await until(() => $("#here > the-deck") && all("#here > a-card").length === 10, "Osaka Harbour Ferry Loop loaded");
});

afterAll(async () => {
  await leave();
  server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test("pocket deck is read-only and switches live between Deck, Timeline and Map with pins", () => {
  const theDeck = $("#here > the-deck");
  expect(part(theDeck, "link").hidden).toBe(true);
  expect(part(theDeck, "qr").hidden).toBe(true);
  expect(part(theDeck, "drop").hidden).toBe(true);
  expect(part(theDeck, "stats").textContent).toContain("9 stops");

  const card = all("#here > a-card")[0]!;
  expect(part(card, "bar").hidden).toBe(true);
  part(card, "tick").click(); // read-only: ignored

  const tabs = all(".views button");
  tabs[1]!.click();
  expect($("#open").dataset.view).toBe("timeline");
  tabs[2]!.click();
  expect($("#open").dataset.view).toBe("map");

  const map = $<JapanMap>("#map");
  const pins = [...map.shadowRoot!.querySelectorAll<HTMLButtonElement>(`[part~="pin"]`)];
  expect(pins.length).toBe(10);
  pins[0]!.click();
  expect(card.getAttribute("data-picked")).toBe("1");
  all("#here > a-card")[1]!.click();
  expect(all("#here > a-card")[1]!.getAttribute("data-picked")).toBe("1");
});
