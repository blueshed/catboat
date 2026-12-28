// Japan SQL rules, views, triggers, pocket links, file uploads, and MCP door.
import { afterAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import { japan } from "../../examples/japan/server.ts";

const dir = `${tmpdir()}/catboat-japan-story-${process.pid}`;
const { db, s, server } = japan(":memory:", 0, "foo", undefined, folder(dir));
const write = (who: string | number, doc: string, kind: string, key: number | null, fields: object | null) =>
  s.write(who, { doc, kind, key: key ?? undefined, fields });
const read = (who: string | number, doc: string) => s.read(who, doc);

afterAll(async () => {
  await server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test("fresh store is seeded with Kyoto, Osaka and Osaka Harbour Ferry Loop decks, with live stats and route km", async () => {
  const decks = await read(1, "decks");
  expect(decks.map((d) => d.fields!.name)).toEqual(["Day in Kyoto", "Day in Osaka", "Osaka Harbour Ferry Loop"]);
  const kyoto = decks[0]!.fields!;
  expect(kyoto.stops).toBe(4);
  expect(kyoto.options).toBe(3);
  expect(Number(kyoto.km)).toBeGreaterThan(5);
  expect(kyoto.cover).toContain("Fushimi_Inari");

  const deck1 = await read(1, "deck/1");
  const head = deck1.find((t) => t.kind === "the-deck")!;
  expect(head.fields!.edit).toBe(1);
  expect(String(head.fields!.path)).toStartWith("/deck?link=");
  const cards = deck1.filter((t) => t.kind === "a-card");
  expect(cards.filter((c) => c.fields!.opt === 0).map((c) => c.fields!.seq)).toEqual([1, 2, 3, 4]);
  expect(cards[0]!.fields!.start).toBe("07:30");
  expect(cards[0]!.fields!.end).toBe("09:00");
  expect(cards.find((c) => c.fields!.opt === 1)!.fields!.seq).toBeNull();
});

test("calendar lists planned stops across all decks chronologically, excluding options", async () => {
  const cal = await read(1, "calendar");
  expect(cal.length).toBe(4 + 5 + 9);
  expect(cal[0]!.fields!.day).toBe("2026-11-14");
  expect(cal.at(-1)!.fields!.day).toBe("2026-11-18");
});

test("calendar moves and resizes planned stops live across deck and decks, preserving inherited deck days", async () => {
  const first = (await read(1, "calendar"))[0]!;
  const id = Number(first.key);
  const origDay = first.fields!.day as string;
  const origStart = first.fields!.start as string;
  const origMins = first.fields!.mins as number;

  // Move to another day/start and resize duration via `calendar`
  await write(1, "calendar", "a-plan", id, { day: "2026-11-15", start: "08:15", mins: 120 });
  const movedCard = (await read(1, "deck/1")).find((t) => t.kind === "a-card" && Number(t.key) === id)!;
  expect([movedCard.fields!.day, movedCard.fields!.start, movedCard.fields!.end, movedCard.fields!.mins]).toEqual([
    "2026-11-15",
    "08:15",
    "10:15",
    120,
  ]);

  // No-op throws nothing changed
  expect(() => write(1, "calendar", "a-plan", id, { day: "2026-11-15", start: "08:15", mins: 120 })).toThrow(
    "nothing changed",
  );

  // Validation refusals hold via `calendar` too
  expect(() => write(1, "calendar", "a-plan", id, { day: "tomorrow" })).toThrow("a day is a real one, as YYYY-MM-DD");
  expect(() => write(1, "calendar", "a-plan", id, { start: "25:00" })).toThrow("a time is HH:MM");
  for (const mins of [2, null])
    expect(() => write(1, "calendar", "a-plan", id, { mins })).toThrow(
      "duration is a whole number of minutes, at least 5",
    );
  const card = (await read(1, "deck/1")).find((t) => t.kind === "a-card")!.key as number;
  for (const [field, says] of [
    ["mode", "mode is see, bike, walk, ferry, train, eat or stay"],
    ["mins", "duration is a whole number of minutes, at least 5"],
    ["opt", "option is 0 or 1"],
    ["done", "visited is 0 or 1"],
  ] as const)
    expect(() => write(1, "deck/1", "a-card", card, { [field]: null })).toThrow(says);

  // Resizing a card with an inherited (null) card.day keeps card.day null and treats identical writes as no-op
  await write(1, "deck/1", "a-card", null, { name: "Inherited Day Stop", start: "10:00", mins: 60 });
  const inherited = (await read(1, "deck/1")).find(
    (t) => t.kind === "a-card" && t.fields!.name === "Inherited Day Stop",
  )!;
  const inheritedId = Number(inherited.key);
  expect(() => write(1, "calendar", "a-plan", inheritedId, { mins: 60 })).toThrow("nothing changed");
  await write(1, "calendar", "a-plan", inheritedId, { mins: 75 });
  // ticked in its deck, or its form saved with the day it shows, it has none of its own still
  await write(1, "deck/1", "a-card", inheritedId, { done: 1 });
  await write(1, "deck/1", "a-card", inheritedId, { day: "2026-11-14", notes: "Bring cash" });
  expect(
    db.query<{ day: string | null }, [number]>(`select day from card where id = ?`).get(inheritedId)!.day,
  ).toBeNull();
  await write(1, "deck/1", "a-card", inheritedId, null);

  // Restore original stop so later tests see seeded state
  await write(1, "calendar", "a-plan", id, { day: origDay, start: origStart, mins: origMins });
});

test("adding, editing, swapping options, ticking visited, and deleting cards and decks", async () => {
  await write(1, "decks", "a-deck", null, {
    name: "Day in Nara",
    place: "Nara",
    day: "2026-11-15",
    summary: "Deer park",
  });
  const nara = (await read(1, "decks")).find((d) => d.fields!.name === "Day in Nara")!;
  const naraId = Number(nara.key);

  await write(1, `deck/${naraId}`, "a-card", null, {
    name: "Todai-ji",
    mode: "see",
    start: "09:00",
    mins: 90,
    lat: 34.689,
    lng: 135.8398,
    area: "Nara Park",
    notes: "Great Buddha Hall",
  });
  const card = (await read(1, `deck/${naraId}`)).find((t) => t.kind === "a-card")!;
  expect(card.fields!.end).toBe("10:30");
  expect(card.fields!.day).toBe("2026-11-15");

  // Edit card, swap to option, tick visited, restore
  await write(1, `deck/${naraId}`, "a-card", Number(card.key), { mins: 120, opt: 1, done: 1 });
  const updated = (await read(1, `deck/${naraId}`)).find((t) => t.kind === "a-card")!;
  expect([updated.fields!.end, updated.fields!.opt, updated.fields!.done, updated.fields!.seq]).toEqual([
    "11:00",
    1,
    1,
    null,
  ]);
  // No-op edit throws nothing changed
  expect(() => write(1, `deck/${naraId}`, "a-card", Number(card.key), { mins: 120 })).toThrow("nothing changed");

  // Edit deck header
  await write(1, `deck/${naraId}`, "the-deck", naraId, { name: "Nara Day Trip", summary: "Deer and temples" });
  expect((await read(1, `deck/${naraId}`)).find((t) => t.kind === "the-deck")!.fields!.name).toBe("Nara Day Trip");
  expect(() => write(1, `deck/${naraId}`, "the-deck", naraId, { name: "Nara Day Trip" })).toThrow("nothing changed");

  // Delete card and deck
  await write(1, `deck/${naraId}`, "a-card", Number(card.key), null);
  expect((await read(1, `deck/${naraId}`)).filter((t) => t.kind === "a-card")).toEqual([]);
  await write(1, `deck/${naraId}`, "the-deck", naraId, null);
  expect((await read(1, "decks")).find((d) => d.key === naraId)).toBeUndefined();
});

test("validation refusals in the app's own words", () => {
  expect(() => write(1, "decks", "a-deck", null, { name: "   " })).toThrow("a deck needs a name");
  for (const day of ["tomorrow", "2027-13-01", "2027-02-31", "-2027-01-01"]) {
    expect(() => write(1, "decks", "a-deck", null, { name: "Bad day", day })).toThrow(
      "a day is a real one, as YYYY-MM-DD",
    );
    expect(() => write(1, "deck/1", "a-card", null, { name: "Bad day", day })).toThrow(
      "a day is a real one, as YYYY-MM-DD",
    );
  }
  expect(() => write(1, "deck/1", "a-card", null, { name: "" })).toThrow("a card needs a name");
  expect(() => write(1, "deck/1", "a-card", null, { name: "Fly", mode: "plane" })).toThrow(
    "mode is see, bike, walk, ferry, train, eat or stay",
  );
  expect(() => write(1, "deck/1", "a-card", null, { name: "Late", start: "25:00" })).toThrow("a time is HH:MM");
  expect(() => write(1, "deck/1", "a-card", null, { name: "Blink", mins: 2 })).toThrow(
    "duration is a whole number of minutes, at least 5",
  );
  expect(() => write(1, "deck/1", "a-card", null, { name: "Pole", lat: 95, lng: 135 })).toThrow(
    "latitude is between -90 and 90",
  );
  expect(() => write(1, "deck/1", "a-card", null, { name: "Far", lat: 35, lng: 190 })).toThrow(
    "longitude is between -180 and 180",
  );
  expect(() => write(1, "deck/1", "a-card", null, { name: "Http", photo: "http://example.com/a.jpg" })).toThrow(
    "a photo link starts with https://",
  );
  expect(() => write(1, "deck/1", "a-card", null, { name: "Link", url: "javascript:alert(1)" })).toThrow(
    "a link starts with https://",
  );
});

test("pocket link reads its deck read-only with no path, and writes change nothing", async () => {
  const { token } = db.query<{ token: string }, []>(`select decrypt(token) token from deck where id = 1`).get()!;
  const pocket = (await s.whoHas(token))!;
  expect(pocket).toBe("deck/1");
  const doc = await read(pocket, "deck");
  const head = doc.find((t) => t.kind === "the-deck")!;
  expect([head.fields!.name, head.fields!.edit, head.fields!.path]).toEqual(["Day in Kyoto", 0, null]);
  expect(() => write(pocket, "deck", "the-deck", 1, { name: "Hacked" })).toThrow("nothing changed");
  expect(() => write(pocket, "deck", "a-card", null, { name: "Intruder" })).toThrow("nothing changed");
  expect(() => write(pocket, "deck", "a-card", 1, { done: 1 })).toThrow("nothing changed");
  expect(() => write(pocket, "deck", "a-card", 1, null)).toThrow("nothing changed");
  expect(() => write(pocket, "calendar", "a-plan", 1, { mins: 120 })).toThrow("nothing changed");
});

test("member removal passes their decks to their inviter", async () => {
  await write(1, "members", "a-member", null, { name: "Sam" });
  const sam = (await read(1, "members")).find((m) => m.fields!.name === "Sam")!;
  await write(Number(sam.key), "decks", "a-deck", null, { name: "Sam's Hakone" });
  const hakone = (await read(1, "decks")).find((d) => d.fields!.name === "Sam's Hakone")!;
  await write(1, "members", "a-member", Number(sam.key), null);
  expect(
    db.query<{ maker: number }, [number]>(`select maker from deck where id = ?`).get(Number(hakone.key))!.maker,
  ).toBe(1);
  await write(1, `deck/${hakone.key}`, "the-deck", Number(hakone.key), null);
});

test("agent at the MCP door reads skill, adds a card live, and sees no pocket link path", async () => {
  await write(1, "members", "a-link", null, { name: "claude" });
  const link = (await read(1, "members")).find((t) => t.kind === "a-link")!;
  const url = `http://localhost:${server.port}${link.fields!.path as string}`;
  const call = async (name: string, args: object) => {
    const res = await fetch(url, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    return (await res.json()).result.content[0].text as string;
  };
  const instructions = await call("read_instructions", {});
  expect(instructions).toContain("Day in Kyoto");
  expect(instructions).toContain("Osaka Harbour Ferry Loop");
  expect(instructions).toContain("mode` is one of `see`, `bike`");

  const deck = JSON.parse(await call("read_doc", { doc: "deck/1" })) as {
    kind: string;
    fields: Record<string, unknown>;
  }[];
  expect(deck.find((t) => t.kind === "the-deck")!.fields.path).toBeNull();

  const added = JSON.parse(
    await call("add_thing", {
      doc: "deck/1",
      kind: "a-card",
      fields: { name: "Kiyomizu-dera", mode: "see", start: "09:30", mins: 75, lat: 34.9949, lng: 135.785 },
    }),
  );
  expect(added.some((t: any) => t.kind === "a-card" && t.fields.name === "Kiyomizu-dera")).toBe(true);
});

test("both main page and carried pocket page bundle and serve HTTP 200 with SSR content", async () => {
  const mainRes = await fetch(`http://localhost:${server.port}/`, { headers: { cookie: "link=foo" } });
  expect(mainRes.status).toBe(200);
  expect(await mainRes.text()).toContain("Day in Kyoto");
  const { token } = db.query<{ token: string }, []>(`select decrypt(token) token from deck where id = 1`).get()!;
  const pocketRes = await fetch(`http://localhost:${server.port}/deck?link=${token}`);
  expect(pocketRes.status).toBe(200);
  expect(await pocketRes.text()).toContain("Fushimi Inari at dawn");
});
