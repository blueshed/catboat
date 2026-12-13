// The seven patterns (`examples/assemblies/patterns/`), each written into one blank page through its door as an
// assembly of its own, tried, and approved by the first member, as a person approves one on their page; then each
// one's rules, written as Peter and Sam, and what each is told; and chat's page in happy-dom, a room joined and
// something said in it.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import { assembly, PATTERNS, write } from "../../examples/assemblies/patterns.ts";
import { blank } from "../../examples/blank/server.ts";
import { browser, enter, leave, part, states, type, until } from "../dom.ts";

const dir = `${tmpdir()}/catboat-blank-patterns-${process.pid}`;
const { db, server, s, writer } = blank(`${dir}.sqlite`, 0, "foo", folder(dir));
const at = `http://localhost:${server.port}`;
let sam = 0;

/** A write, as who: "" once done, or its refusal's words. */
const as = (who: number, doc: string, kind: string, fields: object | null, key?: number) => {
  try {
    s.write(who, { doc, kind, key, fields });
    return "";
  } catch (e) {
    return (e as Error).message;
  }
};
/** A doc's things of a kind, as who reads it. */
const read = (who: number, doc: string, kind: string) => s.read(who, doc).filter((t) => t.kind === kind);
const tried = (key: number) =>
  db.query<{ tried: string }, [number]>(`select tried from assembly where id = ?`).get(key);

beforeAll(async () => {
  for (const name of PATTERNS) {
    const { key } = (JSON.parse(await write(`${at}${writer}`, name)) as { key: number }[])[0]!;
    await until(() => tried(key)?.tried, `${name} tried`);
    expect(tried(key)!.tried).toStartWith("It runs on a copy of the store, and a start after it. No row is lost.");
    s.write(1, { doc: "assemblies", kind: "an-assembly", key, fields: { approved: 1 } });
  }
  s.close(1, ["assemblies"]);
  s.write(1, { doc: "members", kind: "a-member", key: 1, fields: { name: "Peter" } });
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  sam = db.query<{ id: number }, []>(`select id from member where name = 'Sam'`).get()!.id;
});
afterAll(async () => {
  await leave();
  server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
  for (const end of ["", "-wal", "-shm"]) rmSync(`${dir}.sqlite${end}`, { force: true });
});

test("each stands beside the others, and what an agent is told has the words of all seven", async () => {
  const live = db.query<{ name: string }, []>(`select name from assembly_live`).all();
  for (const name of PATTERNS) expect(live.map((l) => l.name)).toContain(`${name}.sql`);
  const told = s.read(1, "skill").map((t) => t.key);
  expect(told).toEqual([...PATTERNS]);
  // written again, a pattern's words take the place of its own, beside the rest
  const again = await assembly(
    "chat",
    db
      .query<{ code: string }, []>(
        `select code from assembly_code c
    join assembly_live l on l.assembly = c.assembly and l.name = c.name where c.name = 'skill.sql'`,
      )
      .get()!.code,
  );
  expect(again.code["skill.sql"]!.match(/'a-word'/g)).toHaveLength(7);
  expect(await write(`${at}${writer}`, "calendar").catch((e: Error) => e.message)).toBe(
    "say one of chat, inbox, poll, board, bookings, reminders, search",
  );
});

test("chat: a room is made by naming it; who is in it says something, who isn't is told why", () => {
  expect(as(1, "rooms", "a-room", { name: "Kitchen" })).toBe("");
  expect(as(1, "rooms", "a-room", { name: " " })).toBe("a room has a name");
  const room = read(1, "rooms", "a-room")[0]!;
  expect(room.fields).toMatchObject({ name: "Kitchen", people: 1, in: 1 });
  expect(as(sam, "room/1", "a-message", { text: "hello" })).toBe("only who is in a room says something in it");
  expect(read(sam, "room/1", "a-message")).toEqual([]);
  expect(as(sam, "rooms", "a-room", { in: 1 }, 1)).toBe("");
  // a room is named whole: `room/1foo` is no room of theirs (review 025)
  expect(as(sam, "room/1foo", "a-message", { text: "hi" })).toBe("only who is in a room says something in it");
  expect(as(sam, "room/1", "a-message", { text: "Me, curry" })).toBe("");
  expect(read(1, "room/1", "a-message").map((m) => m.fields)).toEqual([
    expect.objectContaining({ by: "Sam", text: "Me, curry", mine: 0 }),
  ]);
  // only the last 50 are said
  for (let i = 0; i < 55; i++) as(1, "room/1", "a-message", { text: `m ${i}` });
  expect(read(sam, "room/1", "a-message")).toHaveLength(50);
  expect(as(sam, "rooms", "a-room", { in: 0 }, 1)).toBe("");
  expect(s.read(sam, "room/1")).toEqual([]);
});

test("inbox: a letter goes to someone by name, unread until they read it; to nobody, it is refused", () => {
  expect(as(sam, "inbox", "a-letter", { to: "Peter", text: "The car is booked" })).toBe("");
  expect(as(sam, "inbox", "a-letter", { to: "Nobody", text: "hi" })).toBe("nobody here is called that");
  expect(read(1, "inbox", "the-inbox")[0]!.fields).toEqual({ unread: 1 });
  const [letter] = read(1, "inbox", "a-letter");
  expect(letter!.fields).toMatchObject({ from: "Sam", text: "The car is booked", read: 0 });
  expect(read(sam, "inbox", "a-letter")).toEqual([]);
  expect(as(1, "inbox", "a-letter", { read: 1 }, letter!.key as number)).toBe("");
  expect(read(1, "inbox", "the-inbox")[0]!.fields).toMatchObject({ unread: 0 });
  // Sam can't touch a letter that isn't theirs: it is in no doc of theirs
  expect(as(sam, "inbox", "a-letter", null, letter!.key as number)).toBe("nothing changed");
  expect(as(1, "inbox", "a-letter", null, letter!.key as number)).toBe("");
});

test("poll: a vote each, moved by choosing another, none by choosing it again; only who asked takes it away", () => {
  expect(as(1, "polls", "a-poll", { question: "Where for dinner?" })).toBe("");
  for (const text of ["Curry", "Noodles"]) expect(as(1, "poll/1", "a-choice", { text })).toBe("");
  // a poll named that isn't there is said so, in words (review 025)
  expect(as(1, "poll/999", "a-choice", { text: "Pizza" })).toBe("there is no such poll");
  expect(as(1, "poll/1foo", "a-choice", { text: "Pizza" })).toBe("there is no such poll");
  expect(as(1, "poll/1", "a-choice", { mine: 1 }, 1)).toBe("");
  expect(as(sam, "poll/1", "a-choice", { mine: 1 }, 1)).toBe("");
  expect(as(sam, "poll/1", "a-choice", { mine: 1 }, 2)).toBe("");
  const votes = () => read(1, "poll/1", "a-choice").map((c) => [c.fields!.text, c.fields!.votes, c.fields!.mine]);
  expect(votes()).toEqual([
    ["Curry", 1, 1],
    ["Noodles", 1, 0],
  ]);
  // each choice says the votes in all, so its bar is drawn again when another choice is voted for (review 025)
  expect(read(1, "poll/1", "a-choice").map((c) => c.fields!.of)).toEqual([2, 2]);
  expect(read(sam, "poll/1", "the-poll")[0]!.fields).toMatchObject({ votes: 2, voted: 1 });
  expect(as(1, "poll/1", "a-choice", { mine: 0 }, 1)).toBe("");
  expect(votes()).toEqual([
    ["Curry", 0, 0],
    ["Noodles", 1, 0],
  ]);
  expect(as(sam, "polls", "a-poll", null, 1)).toBe("only who asked a poll takes it away");
  expect(as(1, "polls", "a-poll", null, 1)).toBe("");
  expect(s.read(sam, "polls")).toEqual([]);
});

test("board: my own points, my place, and the top in their order", () => {
  expect(read(1, "board", "my-score")[0]!.fields).toEqual({ points: 0, place: null });
  expect(as(1, "board", "my-score", { points: 120 }, 1)).toBe("");
  expect(as(sam, "board", "my-score", { points: 340 }, sam)).toBe("");
  expect(as(1, "board", "my-score", { points: 1.5 }, 1)).toBe("points are a whole number");
  expect(read(1, "board", "my-score")[0]!.fields).toEqual({ points: 120, place: 2 });
  expect(read(1, "board", "a-player").map((p) => [p.fields!.name, p.fields!.place, p.fields!.me])).toEqual([
    ["Sam", 1, 0],
    ["Peter", 2, 1],
  ]);
});

test("bookings: from one time to another, a clash said and not refused, and only mine moved or taken away", () => {
  expect(as(1, "spaces", "a-space", { name: "Meeting room" })).toBe("");
  expect(as(1, "space/1", "a-booking", { starts: "2027-01-04T09:00", ends: "2027-01-04T10:00" })).toBe("");
  expect(as(sam, "space/1", "a-booking", { starts: "2027-01-04T09:30", ends: "2027-01-04T11:00" })).toBe("");
  expect(as(sam, "space/1", "a-booking", { starts: "2027-01-04T14:00", ends: "2027-01-04T13:00" })).toBe(
    "a booking ends after it starts",
  );
  expect(as(sam, "space/999", "a-booking", { starts: "2027-01-04T09:00", ends: "2027-01-04T10:00" })).toBe(
    "there is no such space",
  );
  expect(as(sam, "space/monday", "a-booking", { starts: "monday", ends: "2027-01-04T13:00" })).toBe(
    "there is no such space",
  );
  expect(as(sam, "space/1", "a-booking", { starts: "monday", ends: "2027-01-04T13:00" })).toBe(
    "a booking starts at a day and a time",
  );
  const clash = () => read(1, "space/1", "a-booking").map((b) => [b.fields!.by, b.fields!.clash, b.fields!.mine]);
  expect(clash()).toEqual([
    ["Peter", 1, 1],
    ["Sam", 1, 0],
  ]);
  const mine = read(1, "space/1", "a-booking")[0]!.key as number;
  expect(as(sam, "space/1", "a-booking", null, mine)).toBe("only who booked it takes it away");
  expect(as(sam, "space/1", "a-booking", { starts: "2027-01-05T09:00" }, mine)).toBe("only who booked it moves it");
  // moved after Sam's, it stands after it, and neither clashes
  expect(as(1, "space/1", "a-booking", { starts: "2027-01-05T09:00", ends: "2027-01-05T10:00" }, mine)).toBe("");
  expect(clash()).toEqual([
    ["Sam", 0, 0],
    ["Peter", 0, 1],
  ]);
  expect(read(1, "spaces", "a-space")[0]!.fields).toEqual({ name: "Meeting room", bookings: 2 });
});

test("reminders: each their own, the soonest first, saying once it is due", () => {
  expect(as(1, "reminders", "a-reminder", { text: "Book the train", due: "2099-02-01T09:00:00.000Z" })).toBe("");
  expect(as(1, "reminders", "a-reminder", { text: "Renew passport", due: "2026-01-01T09:00:00Z" })).toBe("");
  expect(as(1, "reminders", "a-reminder", { text: "x", due: "soon" })).toBe(
    "a reminder is due at a moment, such as 2027-01-04T09:00:00Z",
  );
  expect(read(1, "reminders", "a-reminder").map((r) => [r.fields!.text, r.fields!.due, r.fields!.now])).toEqual([
    ["Renew passport", "2026-01-01T09:00:00Z", 1],
    ["Book the train", "2099-02-01T09:00:00Z", 0],
  ]);
  expect(s.read(sam, "reminders")).toEqual([]);
  const train = read(1, "reminders", "a-reminder")[1]!.key as number;
  expect(as(1, "reminders", "a-reminder", { due: "later" }, train)).toBe(
    "a reminder is due at a moment, such as 2027-01-04T09:00:00Z",
  );
  expect(as(1, "reminders", "a-reminder", { due: "2020-01-01T00:00:00Z" }, train)).toBe("");
  expect(read(1, "reminders", "a-reminder").map((r) => r.fields!.text)).toEqual(["Book the train", "Renew passport"]);
  expect(as(1, "reminders", "a-reminder", null, train)).toBe("");
});

test("search: each their own words; whatever is typed is words, never the index's own syntax", () => {
  for (const text of ["Kyoto temple in the morning", "Osaka street food", "Temple gardens close at five"])
    expect(as(sam, "search", "a-note", { text })).toBe("");
  expect(read(1, "search", "a-note")).toEqual([]);
  expect(as(1, "search", "the-search", { words: "temple" }, 1)).toBe("");
  expect(read(1, "search", "a-note").map((n) => n.fields!.text)).toEqual([
    "Kyoto temple in the morning",
    "Temple gardens close at five",
  ]);
  expect(as(1, "search", "the-search", { words: 'temple   "gardens' }, 1)).toBe("");
  expect(read(1, "search", "a-note").map((n) => n.fields!.text)).toEqual(["Temple gardens close at five"]);
  expect(as(1, "search", "the-search", { words: "a*b (c OR" }, 1)).toBe("");
  expect(read(1, "search", "a-note")).toEqual([]);
  // Sam asked nothing: none found; a note of Sam's is Sam's to take away, and its words leave the index
  expect(read(sam, "search", "the-search")[0]!.fields).toEqual({ words: "", notes: 3 });
  expect(as(sam, "search", "the-search", { words: "osaka" }, sam)).toBe("");
  const osaka = read(sam, "search", "a-note")[0]!;
  expect(osaka.fields).toEqual({ text: "Osaka street food", mine: 1 });
  expect(as(1, "search", "the-search", { words: "osaka" }, 1)).toBe("");
  expect(as(1, "search", "a-note", null, osaka.key as number)).toBe("only who wrote a note takes it away");
  db.run(`update note set text = 'Osaka noodles' where id = ?`, [osaka.key]);
  expect(read(sam, "search", "a-note")[0]!.fields).toEqual({ text: "Osaka noodles", mine: 1 });
  expect(as(sam, "search", "a-note", null, osaka.key as number)).toBe("");
  expect(read(1, "search", "a-note")).toEqual([]);
});

test("chat's page: the rooms in the column; one joined opens beside them, and what is said is in it", async () => {
  as(1, "rooms", "a-room", { name: "Trip" });
  browser.link = "foo";
  enter(`${at}/chat`);
  const html = await (await fetch(`${at}/chat`, { headers: { cookie: "link=foo" } })).text();
  document.body.innerHTML = html.slice(html.indexOf(">", html.indexOf("<body")) + 1, html.indexOf("</body>"));
  await import("../../examples/blank/page.ts");
  const $ = (q: string) => document.querySelector(q) as HTMLElement;
  await until(() => document.querySelectorAll("#list > a-room").length === 2, "the rooms");
  await until(() => [...document.querySelectorAll("catboat-doc")].every((d) => states.get(d)?.has("in")), "its docs");
  expect(($("#room") as HTMLElement).hidden).toBe(true);
  const kitchen = $(`#list > a-room[key="1"]`);
  expect(part(kitchen, "join").textContent).toBe("Leave");
  expect(part<HTMLAnchorElement>(kitchen, "open").getAttribute("href")).toBe("#/room/1");
  as(1, "rooms", "a-room", { in: 0 }, 1);
  await until(() => part(kitchen, "join").textContent === "Join", "out of the kitchen");
  expect(part<HTMLAnchorElement>(kitchen, "open").hasAttribute("href")).toBe(false);
  part(kitchen, "join").click();
  await until(() => kitchen.getAttribute("in") === "1", "in again");
  location.hash = "#/room/1";
  await until(() => $("#here > the-room"), "the kitchen open");
  expect($("#room").hidden).toBe(false);
  expect(part($("#here > the-room"), "words").textContent).toBe("Kitchen");
  type($("#say") as HTMLInputElement, "Who's cooking?");
  const said = () =>
    [...document.querySelectorAll("#here > a-message")].find((m) => m.getAttribute("text") === "Who's cooking?");
  await until(said, "said");
  expect([...document.querySelectorAll("#here > a-message")].at(-1)).toBe(said()!);
  expect(part(said()!, "words").textContent).toBe("Who's cooking?");
  expect(part(said()!, "by").textContent).toBe("Peter");
  expect(($("#say") as HTMLInputElement).value).toBe("");
  type($("#new-room") as HTMLInputElement, "Garden");
  await until(() => document.querySelectorAll("#list > a-room").length === 3, "the garden");
});
