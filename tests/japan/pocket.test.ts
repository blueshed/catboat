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
  $("#here").setAttribute("guest", "");
  await import("../../examples/japan/deck.ts");
  await until(() => $("#here > the-deck") && all("#here > a-card").length === 10, "Osaka Harbour Ferry Loop loaded");
});

afterAll(async () => {
  await leave();
  await server.stop(true);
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
  const tiles = [...map.shadowRoot!.querySelectorAll<HTMLImageElement>(`[part~="tile"]`)];
  expect(tiles.length).toBeGreaterThan(0);
  expect(tiles.every((img) => img.referrerPolicy === "origin")).toBe(true);
  const pins = [...map.shadowRoot!.querySelectorAll<HTMLButtonElement>(`[part~="pin"]`)];
  expect(pins.length).toBe(10);
  pins[0]!.click();
  expect(card.classList.contains("picked")).toBe(true);
  all("#here > a-card")[1]!.click();
  expect(all("#here > a-card")[1]!.classList.contains("picked")).toBe(true);
});

test("guest pocket link reads uploaded card photos via /file/:name (todo 267)", async () => {
  const { token } = db.query<{ token: string }, []>(`select decrypt(token) token from deck where id = 3`).get()!;
  const at = `http://localhost:${server.port}`;
  const up = await fetch(`${at}/file/ferry.png`, {
    method: "PUT",
    headers: { cookie: "link=foo" },
    body: new Uint8Array([137, 80, 78, 71]),
  });
  expect(up.status).toBe(201);
  const file = await up.text();
  db.run(`update card set file = ? where deck = 3 and id = (select min(id) from card where deck = 3)`, [file]);
  expect((await fetch(`${at}/file/${file}?doc=deck&link=${token}`)).status).toBe(200);
});
