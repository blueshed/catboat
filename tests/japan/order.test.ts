// Where a stop stands in its deck: by its day and time, and by the deck's own day where it says none.
import { afterAll, expect, test } from "bun:test";

import { japan } from "../../examples/japan/server.ts";

const { db, s, server } = japan(":memory:", 0, "foo");
afterAll(async () => {
  await server.stop(true);
  db.close();
});

test("a stop with no day of its own stands at its time in the deck's day, not before every other", async () => {
  await s.write(1, { doc: "decks", kind: "a-deck", fields: { name: "Two days", day: "2027-04-01" } });
  const deck = (await s.read(1, "decks")).find((t) => t.fields!.name === "Two days")!.key;
  const doc = `deck/${deck}`;
  const add = (name: string, day: string | null, start: string | null, lat: number) =>
    s.write(1, { doc, kind: "a-card", fields: { name, mode: "see", day, start, mins: 30, lat, lng: 135 } });
  await add("Second day", "2027-04-02", "09:00", 35.2);
  await add("Morning", "2027-04-01", "09:00", 35);
  await add("Afternoon", null, "14:00", 35.1);
  await add("Some time", null, null, 35.1);
  const stops = (await s.read(1, doc)).filter((t) => t.kind === "a-card");
  expect(stops.map((t) => [t.fields!.seq, t.fields!.name, t.fields!.day])).toEqual([
    [1, "Morning", "2027-04-01"],
    [2, "Afternoon", "2027-04-01"],
    [3, "Some time", "2027-04-01"],
    [4, "Second day", "2027-04-02"],
  ]);
  // and the way between them is measured in that order: 0.2 of a degree, and none of it twice
  expect(stops.length && (await s.read(1, "decks")).find((t) => t.key === deck)!.fields!.km).toBe(22.3);
});
