// Calendar's docs, written as its members write them: who reads and changes which calendar, where each tab looks, an event
// moved from one window to another, the agenda's pages, and how a window is asked for among some 3,500 events.
import { afterEach, expect, setSystemTime, test } from "bun:test";

import { Unchanged } from "catboat";

import { calendar } from "../../examples/calendar/server.ts";

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

const ROOT = 1;
const [PERSONAL, WORK, RELEASES] = [1, 2, 3];

/** Calendar, started on a day, with Sam in it, who may write in Work and only read Releases. */
async function start(day = "2027-01-15") {
  // what it starts with is laid about the day it is started
  setSystemTime(new Date(`${day}T12:00:00`));
  const { s, db, server } = calendar(":memory:", 0, "root-tok");
  setSystemTime();
  stops.push(async () => {
    await server.stop(true);
    db.close();
  });
  const things = async (who: number, doc: string, kind: string) =>
    (await s.read(who, doc)).filter((t) => t.kind === kind);
  const newest = (table: string) => db.query<{ id: number }, []>(`select max(id) id from ${table}`).get()!.id;
  const share = (fields: object) => s.write(ROOT, { doc: "calendars", kind: "a-share", fields: { ...fields } });
  const look = (who: number, tab: string, fields: object = {}) =>
    s.write(who, { doc: `window/${tab}`, kind: "the-window", fields: { ...fields } });
  const change = (who: number, doc: string, kind: string, key: string | number, fields: object | null) =>
    s.write(who, { doc, kind, key, fields });
  const event = (who: number, key: string | number, fields: object | null) =>
    change(who, `event/${key}`, "the-event", key, fields);
  await s.write(ROOT, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const sam = newest("member");
  await share({ calendar: WORK, name: "Sam", role: "edit" });
  await share({ calendar: RELEASES, name: "Sam" });
  return { s, db, sam, things, newest, share, look, change, event };
}

test("what it starts with is about the day it is started: this month and the next, and work on days that are worked", async () => {
  // the Wednesday before Christmas, whose month ends before New Year's Day; and a Saturday
  const about = async (day: string) =>
    (await start(day)).db
      .query<{ title: string; starts: string; ends: string }, []>(
        `select title, starts, ends from event
         where title in ('Leeds train', 'York sync', 'Hull sync', 'Go or no-go', 'Mum to stay', 'Month-end freeze') order by id`,
      )
      .all()
      .map((e) => `${e.title}: ${e.starts.slice(0, 10)} to ${e.ends.slice(0, 10)}`);
  expect(await about("2026-12-23")).toEqual([
    "Leeds train: 2026-12-31 to 2026-12-31",
    "York sync: 2026-12-23 to 2026-12-23",
    "Hull sync: 2026-12-23 to 2026-12-23",
    "Go or no-go: 2027-01-04 to 2027-01-04",
    "Mum to stay: 2026-12-23 to 2026-12-25",
    "Month-end freeze: 2026-12-29 to 2027-01-02",
  ]);
  expect((await about("2027-02-27"))[1]).toBe("York sync: 2027-03-01 to 2027-03-01");
});

test("a calendar is read by its owner and those it is shared with, and changed by its owner", async () => {
  const { s, sam, things, newest, change } = await start();
  const names = async (who: number) => (await things(who, "calendars", "a-calendar")).map((t) => t.fields!.name);
  const add = (who: number, fields: object) =>
    s.write(who, { doc: "calendars", kind: "a-calendar", fields: { ...fields } });

  expect(await names(ROOT)).toEqual(["Personal", "Work", "Releases"]);
  await add(sam, { name: " Sam's own " });
  const own = newest("calendar");
  expect((await things(sam, "calendars", "a-calendar")).map((t) => t.fields)).toEqual([
    expect.objectContaining({ name: "Work", owner_name: "Root", mine: 0, can_edit: 1 }),
    expect.objectContaining({ name: "Releases", owner_name: "Root", mine: 0, can_edit: 0 }),
    expect.objectContaining({ name: "Sam's own", owner_name: "Sam", mine: 1, can_edit: 1, colour: 1, event_count: 0 }),
  ]);
  expect(await names(ROOT)).toHaveLength(3);

  expect(() => add(ROOT, { name: "  " })).toThrow("a calendar needs a name");
  expect(() => add(ROOT, { name: "Bad", colour: 9 })).toThrow("a calendar colour is 1 to 6");
  await change(ROOT, "calendars", "a-calendar", PERSONAL, { name: "Home", colour: 6 });
  expect((await things(ROOT, "calendars", "a-calendar"))[0]!.fields).toMatchObject({ name: "Home", colour: 6 });
  expect(() => change(ROOT, "calendars", "a-calendar", PERSONAL, { name: "Home" })).toThrow(Unchanged);
  expect(() => change(sam, "calendars", "a-calendar", WORK, { name: "Mine!" })).toThrow(
    "only the owner changes a calendar",
  );
  expect(() => change(sam, "calendars", "a-calendar", WORK, null)).toThrow("only the owner deletes a calendar");
  await change(sam, "calendars", "a-calendar", own, null);
  expect(await names(sam)).toEqual(["Work", "Releases"]);
});

test("a calendar is shared by its owner, to be read or written in, by a member's name", async () => {
  const { s, sam, things, share, change } = await start();
  const shares = async () => (await things(ROOT, "calendars", "a-share")).map((t) => [t.key, t.fields!.role]);
  expect(await shares()).toEqual([
    [`${WORK}:${sam}`, "edit"],
    [`${RELEASES}:${sam}`, "view"],
  ]);

  await expect(
    s.write(sam, { doc: "calendars", kind: "a-share", fields: { calendar: PERSONAL, name: "Sam" } }),
  ).rejects.toThrow("only the owner shares a calendar");
  expect(() => share({ calendar: PERSONAL, name: "Ghost" })).toThrow("nobody of that name is in");
  expect(() => share({ calendar: PERSONAL, name: "Root" })).toThrow("you already own that calendar");
  expect(() => share({ calendar: WORK, name: "sam" })).toThrow("already shared with them");
  expect(() => share({ calendar: PERSONAL, name: "Sam", role: "admin" })).toThrow("a share role is view or edit");
  await s.write(ROOT, { doc: "members", kind: "a-member", fields: { name: "sam" } });
  expect(() => share({ calendar: PERSONAL, name: "Sam" })).toThrow("more than one member has that name");

  // who it is shared with is the owner's to see, and so to change
  expect(await things(sam, "calendars", "a-share")).toEqual([]);
  expect(() => change(sam, "calendars", "a-share", `${RELEASES}:${sam}`, { role: "edit" })).toThrow(Unchanged);
  await change(ROOT, "calendars", "a-share", `${RELEASES}:${sam}`, { role: "edit" });
  expect((await shares())[1]).toEqual([`${RELEASES}:${sam}`, "edit"]);
  await change(ROOT, "calendars", "a-share", `${RELEASES}:${sam}`, null);
  expect((await things(sam, "calendars", "a-calendar")).map((t) => t.fields!.name)).toEqual(["Work"]);
});

test("a tab's window is its member's own, kept as it was left until it isn't seen for 30 days", async () => {
  const { s, db, sam, look, change } = await start();
  const at = async (who: number, tab: string) => (await s.read(who, `window/${tab}`))[0]?.fields;

  // asked for with no day, it opens on today
  await look(ROOT, "tab");
  expect(await at(ROOT, "tab")).toMatchObject({ mode: "month", anchor: new Date().toISOString().slice(0, 10), q: "" });
  // another member's tab may have the same name
  await look(sam, "tab", { mode: "week", anchor: "2027-01-15" });
  expect(await at(sam, "tab")).toMatchObject({ mode: "week", anchor: "2027-01-15" });
  expect((await at(ROOT, "tab"))!.mode).toBe("month");
  // a page loaded again asks for the window it has
  await look(sam, "tab", { mode: "month", anchor: "2027-05-01" });
  await look(sam, "tab", { mode: "month", anchor: "2027-05-01" });
  expect(await at(sam, "tab")).toMatchObject({ mode: "week", anchor: "2027-01-15" });
  expect(() => look(ROOT, "bad", { anchor: "2027-02-31" })).toThrow("anchor must be a real YYYY-MM-DD");
  expect(() => change(sam, "window/tab", "the-window", "tab", { mode: "year" })).toThrow(
    "mode is month, week or agenda",
  );

  db.run(`update tab_window set seen = date('now', '-31 days') where owner = ?`, [sam]);
  await look(ROOT, "tab");
  expect(await at(sam, "tab")).toBeUndefined();
  expect(await at(ROOT, "tab")).toBeDefined();
});

test("a window shows whole weeks, of the calendars its member can read, and is told of an event that comes or goes", async () => {
  const { s, sam, things, look, change, event } = await start();
  const titled = async (tab: string, title: string, who = ROOT) =>
    (await things(who, `window/${tab}`, "an-event")).find((t) => t.fields!.title === title);
  await look(ROOT, "jan", { anchor: "2027-01-15" });
  await look(ROOT, "feb", { anchor: "2027-02-15" });
  await look(ROOT, "mar", { anchor: "2027-03-15" });
  await s.open(ROOT, "window/jan");
  await s.open(ROOT, "window/feb");

  // March 2027 begins on a Monday, and its last week ends on 4 April
  const days = (await things(ROOT, "window/mar", "an-event")).map((t) => String(t.fields!.starts).slice(0, 10));
  expect([days[0], days.at(-1)]).toEqual(["2027-03-01", "2027-04-04"]);
  // an event over days is in each month it touches
  expect((await titled("jan", "Month-end freeze"))!.key).toBe((await titled("feb", "Month-end freeze"))!.key);

  // from the last of January to the first of February: gone from the one window, come to the other, by one write
  const { key } = (await titled("jan", "Leeds train"))!;
  expect(await titled("feb", "Leeds train")).toBeUndefined();
  const told = await event(ROOT, key, { starts: "2027-02-01T10:00", ends: "2027-02-01T11:00" });
  expect(
    told.filter((m) => m.key === key).map((m) => [m.doc, (m.fields as { starts: string } | null)?.starts]),
  ).toEqual([
    ["window/jan", undefined],
    ["window/feb", "2027-02-01T10:00"],
  ]);
  // moved in a window it is changed as in its own doc, and the rest of it is kept
  await change(ROOT, "window/feb", "an-event", key, { starts: "2027-02-02T10:00", ends: "2027-02-02T11:00" });
  expect((await s.read(ROOT, `event/${key}`))[0]!.fields).toMatchObject({
    starts: "2027-02-02T10:00",
    title: "Leeds train",
    notes: "Seats are booked.",
  });

  // looked for by its words or its calendar, in this window alone; one that no longer has the words goes
  await change(ROOT, "window/jan", "the-window", "jan", { mode: "week", q: "sync" });
  expect((await things(ROOT, "window/jan", "an-event")).map((t) => t.fields!.title)).toEqual([
    "York sync",
    "Hull sync",
  ]);
  expect((await s.read(ROOT, "window/feb"))[0]!.fields).toMatchObject({ mode: "month", q: "" });
  await event(ROOT, (await titled("jan", "York sync"))!.key, { title: "Check-in" });
  expect((await things(ROOT, "window/jan", "an-event")).map((t) => t.fields!.title)).toEqual(["Hull sync"]);
  await change(ROOT, "window/jan", "the-window", "jan", { mode: "month", q: null, calendar: RELEASES });
  const shown = new Set((await things(ROOT, "window/jan", "an-event")).map((t) => t.fields!.calendar_name));
  expect([...shown]).toEqual(["Releases"]);

  // Sam looks at the same month, and not at what isn't shared; asking for that calendar alone shows nothing
  await look(sam, "jan", { anchor: "2027-01-15" });
  expect(new Set((await things(sam, "window/jan", "an-event")).map((t) => t.fields!.calendar_name))).toEqual(
    new Set(["Work", "Releases"]),
  );
  await change(sam, "window/jan", "the-window", "jan", { calendar: PERSONAL });
  expect(await things(sam, "window/jan", "an-event")).toEqual([]);

  await event(ROOT, key, null);
  expect(await titled("feb", "Leeds train")).toBeUndefined();
});

test("an event is written by whoever may write in its calendar, at times there are", async () => {
  const { s, db, sam, newest, look, change, event } = await start();
  await look(sam, "tab", { anchor: "2027-01-15" });
  const add = (fields: object) =>
    s.write(sam, {
      doc: "window/tab",
      kind: "an-event",
      fields: { calendar: WORK, title: "Review", starts: "2027-01-20T14:00", ...fields },
    });
  await add({ title: " Leap day ", starts: "2028-02-29T10:00" });
  const mine = newest("event");
  expect((await s.read(ROOT, `event/${mine}`))[0]!.fields).toMatchObject({
    title: "Leap day",
    ends: "2028-02-29T10:00",
    notes: "",
  });

  for (const starts of ["2027-02-31T10:00", "2027-01-05T24:00", "2027-13-01T09:00", "2027-01-05", "now"])
    expect(() => add({ starts })).toThrow("start time must be a real YYYY-MM-DDTHH:MM");
  expect(() => add({ ends: "2027-01-20T24:00" })).toThrow("end time must be a real YYYY-MM-DDTHH:MM");
  expect(() => add({ ends: "2027-01-20T13:00" })).toThrow("an event can't end before it starts");
  expect(() => add({ title: " " })).toThrow("an event needs a title");
  expect(() => event(sam, mine, { title: "Leap day" })).toThrow(Unchanged);

  const release = db
    .query<{ id: number }, []>(`select id from event where calendar = ${RELEASES} and starts like '2027-01-1%' limit 1`)
    .get()!.id;
  expect(() => add({ calendar: RELEASES })).toThrow("you cannot add events to that calendar");
  expect(() => event(sam, release, { title: "Nope" })).toThrow("you cannot edit events on that calendar");
  expect(() => change(sam, "window/tab", "an-event", release, { starts: "2027-01-10T09:00" })).toThrow(
    "you cannot edit events on that calendar",
  );
  expect(() => event(sam, release, null)).toThrow("you cannot delete events on that calendar");
  expect(() => event(sam, mine, { calendar: RELEASES })).toThrow("you cannot move events into that calendar");

  const personal = db.query<{ id: number }, []>(`select id from event where calendar = ${PERSONAL} limit 1`).get()!.id;
  expect(await s.read(sam, `event/${personal}`)).toEqual([]);
});

test("the agenda is read a page at a time, with none missed or shown twice", async () => {
  const { s, db, sam, things, look, change } = await start();
  await look(ROOT, "agenda", { mode: "agenda", anchor: "2027-01-15" });
  const window = async () => (await s.read(ROOT, "window/agenda"))[0]!.fields!;
  const turn = (page: unknown) => change(ROOT, "window/agenda", "the-window", "agenda", { page });
  const seen: unknown[] = [];
  for (let page = 0; page < 4; page++) {
    const events = await things(ROOT, "window/agenda", "an-event");
    expect(events).toHaveLength(25);
    seen.push(...events.map((t) => t.key));
    await turn((await window()).next_page);
    // one put before this page moves nothing on it
    db.run(
      `insert into event (calendar, title, starts, ends) values (1, 'Early', '2027-01-15T00:00', '2027-01-15T00:00')`,
    );
  }
  const expected = db
    .query<{ id: number }, []>(
      `select id from event where starts >= '2027-01-15' and title <> 'Early' order by starts, id limit 100`,
    )
    .all();
  expect(seen).toEqual(expected.map((e) => e.id));

  // to look somewhere else begins at the first page there, and the last page has no next
  await change(ROOT, "window/agenda", "the-window", "agenda", { anchor: "2028-12-30" });
  expect(await window()).toMatchObject({ page: "", next_page: null });
  expect((await things(ROOT, "window/agenda", "an-event")).length).toBeWithin(1, 25);
  await look(sam, "none", { mode: "agenda", anchor: "2030-01-01" });
  expect(await s.read(sam, "window/none")).toHaveLength(1);
});

test("a window is asked for by its calendars' index, and never by reading every event", async () => {
  const { db, look } = await start();
  await look(ROOT, "agenda", { mode: "agenda", anchor: "2027-01-15" });
  const plan = db
    .query<{ detail: string }, []>(
      `explain query plan select kind, key, fields, sort from doc_window where who = 1 and doc = 'window/agenda'`,
    )
    .all()
    .map((r) => r.detail);
  expect(plan.filter((step) => /^SCAN (e|event)\b/.test(step))).toEqual([]);
  expect(plan.some((step) => step.includes("event_calendar_starts (calendar=? AND starts>?)"))).toBe(true);
});
