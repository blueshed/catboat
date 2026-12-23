// Story, permissions, per-tab window isolation, live cross-boundary moves, keyset cursor paging, and index plans
// for the Calendar example (todo 306) over some 3,500 seeded events spanning 2025–2028.
import { Database } from "bun:sqlite";
import { afterEach, expect, setSystemTime, test } from "bun:test";

import { Unchanged } from "catboat";

import { calendar } from "../../examples/calendar/server.ts";
import { health } from "../../src/touched.ts";

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

function start(day = "2027-01-15") {
  // what it starts with is laid about the day it is started
  setSystemTime(new Date(`${day}T12:00:00`));
  const app = calendar(":memory:", 0, "root-tok");
  setSystemTime();
  stops.push(async () => {
    await app.server.stop(true);
    app.db.close();
  });
  const refused = (fn: () => unknown) => {
    try {
      fn();
      return undefined;
    } catch (e) {
      return (e as Error).message;
    }
  };
  // Invite Sam (id 2), share Work (id 2) as edit and Releases (id 3) as view, and create Sam Private (id 4).
  app.s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const sam = app.db.query<{ id: number }, []>(`select id from member where name = 'Sam'`).get()!.id;
  app.s.write(1, { doc: "calendars", kind: "a-share", fields: { calendar: 2, name: "Sam", role: "edit" } });
  app.s.write(1, { doc: "calendars", kind: "a-share", fields: { calendar: 3, name: "Sam", role: "view" } });
  app.s.write(sam, { doc: "calendars", kind: "a-calendar", fields: { name: "Sam Private", colour: 2 } });
  const samCal = app.db.query<{ id: number }, [number]>(`select id from calendar where owner = ?`).get(sam)!.id;
  app.s.write(sam, { doc: "calendars", kind: "a-calendar", fields: { name: "Temp", colour: 4 } });
  const tempCal = app.db.query<{ id: number }, []>(`select max(id) id from calendar`).get()!.id;
  app.s.write(sam, { doc: "calendars", kind: "a-calendar", key: tempCal, fields: null });
  return { ...app, sam, samCal, refused };
}

test("what it starts with is about the day it is started: this month and the next, and work on days that are worked", () => {
  // the Wednesday before Christmas, whose month ends before New Year's Day; and a Saturday
  const about = (day: string) =>
    start(day)
      .db.query<{ title: string; starts: string; ends: string }, []>(
        `select title, starts, ends from event
         where title in ('Leeds train', 'York sync', 'Hull sync', 'Go or no-go', 'Mum to stay', 'Month-end freeze') order by id`,
      )
      .all()
      .map((e) => `${e.title}: ${e.starts.slice(0, 10)} to ${e.ends.slice(0, 10)}`);
  expect(about("2026-12-23")).toEqual([
    "Leeds train: 2026-12-31 to 2026-12-31",
    "York sync: 2026-12-23 to 2026-12-23",
    "Hull sync: 2026-12-23 to 2026-12-23",
    "Go or no-go: 2027-01-04 to 2027-01-04",
    "Mum to stay: 2026-12-23 to 2026-12-25",
    "Month-end freeze: 2026-12-29 to 2027-01-02",
  ]);
  expect(about("2027-02-27")[1]).toBe("York sync: 2027-03-01 to 2027-03-01");
  // a window is asked for with no day: it opens on today
  const { s, db } = start();
  s.write(1, { doc: "window/plain", kind: "the-window", fields: {} });
  const { anchor, day } = db
    .query<{ anchor: string; day: string }, []>(`select anchor, date('now') day from tab_window where id = 'plain'`)
    .get()!;
  expect(anchor).toBe(day);
});

test("private and shared calendars, shares, and every role refusal", () => {
  const { db, s, sam, samCal, refused } = start();
  // Seed holds 3,550 events across 2025–2028 (including two multi-day spanning events).
  expect(db.query<{ n: number }, []>(`select count(*) n from event`).get()!.n).toBe(3550);
  expect(
    s
      .read(1, "calendars")
      .filter((t) => t.kind === "a-calendar")
      .map((t) => t.fields!.name),
  ).toEqual(["Personal", "Work", "Releases"]);
  expect(
    s
      .read(sam, "calendars")
      .filter((t) => t.kind === "a-calendar")
      .map((t) => [t.fields!.name, t.fields!.mine, t.fields!.can_edit]),
  ).toEqual([
    ["Work", 0, 1],
    ["Releases", 0, 0],
    ["Sam Private", 1, 1],
  ]);

  // Calendar validation and ownership refusals.
  expect(refused(() => s.write(1, { doc: "calendars", kind: "a-calendar", fields: { name: "   " } }))).toBe(
    "a calendar needs a name",
  );
  expect(refused(() => s.write(1, { doc: "calendars", kind: "a-calendar", fields: { name: "Bad", colour: 9 } }))).toBe(
    "a calendar colour is 1 to 6",
  );
  expect(refused(() => s.write(sam, { doc: "calendars", kind: "a-calendar", key: 2, fields: { name: "Mine!" } }))).toBe(
    "only the owner changes a calendar",
  );
  expect(refused(() => s.write(sam, { doc: "calendars", kind: "a-calendar", key: 2, fields: null }))).toBe(
    "only the owner deletes a calendar",
  );
  s.write(1, { doc: "calendars", kind: "a-calendar", key: 1, fields: { name: "Home", colour: 6 } });
  expect(s.read(1, "calendars").find((t) => t.key === 1)!.fields).toMatchObject({ name: "Home", colour: 6 });

  // Share rules and refusals.
  expect(refused(() => s.write(sam, { doc: "calendars", kind: "a-share", fields: { calendar: 1, name: "Sam" } }))).toBe(
    "only the owner shares a calendar",
  );
  expect(refused(() => s.write(1, { doc: "calendars", kind: "a-share", fields: { calendar: 1, name: "Ghost" } }))).toBe(
    "nobody of that name is in",
  );
  expect(refused(() => s.write(1, { doc: "calendars", kind: "a-share", fields: { calendar: 1, name: "Root" } }))).toBe(
    "you already own that calendar",
  );
  expect(refused(() => s.write(1, { doc: "calendars", kind: "a-share", fields: { calendar: 2, name: "Sam" } }))).toBe(
    "already shared with them",
  );
  // Non-owners cannot see `a-share` rows on `doc_calendars`, so edits/deletes match nothing (`Unchanged`).
  expect(() => s.write(sam, { doc: "calendars", kind: "a-share", key: `2:${sam}`, fields: { role: "view" } })).toThrow(
    Unchanged,
  );
  expect(() => s.write(sam, { doc: "calendars", kind: "a-share", key: `2:${sam}`, fields: null })).toThrow(Unchanged);
  expect(
    refused(() => s.write(1, { doc: "calendars", kind: "a-share", key: `2:${sam}`, fields: { role: "admin" } })),
  ).toBe("a share role is view or edit");
  s.write(1, { doc: "calendars", kind: "a-share", key: `3:${sam}`, fields: { role: "edit" } });
  s.write(1, { doc: "calendars", kind: "a-share", key: `3:${sam}`, fields: { role: "view" } });
  s.write(1, { doc: "calendars", kind: "a-share", key: `3:${sam}`, fields: null });
  expect(s.read(sam, "calendars").some((t) => t.kind === "a-calendar" && t.key === 3)).toBe(false);

  // Sam adds an event to Sam Private; Root cannot read or touch it.
  s.write(sam, {
    doc: "window/sam-tab",
    kind: "the-window",
    fields: { mode: "month", anchor: "2027-01-15" },
  });
  s.write(sam, {
    doc: "window/sam-tab",
    kind: "an-event",
    fields: { calendar: samCal, title: "Secret dentist", starts: "2027-01-20T14:00", ends: "2027-01-20T15:00" },
  });
  const secretId = db.query<{ id: number }, []>(`select max(id) id from event`).get()!.id;
  expect(s.read(1, `event/${secretId}`)).toEqual([]);
  expect(s.read(sam, `event/${secretId}`)[0]!.fields).toMatchObject({ title: "Secret dentist", can_edit: 1 });
  expect(refused(() => s.write(1, { doc: "window/sam-tab", kind: "the-window", fields: { mode: "week" } }))).toBe(
    "that tab belongs to another member",
  );
  expect(() =>
    s.write(1, { doc: "window/sam-tab", kind: "the-window", key: "sam-tab", fields: { mode: "week" } }),
  ).toThrow(Unchanged);
});

test("per-tab window isolation and live cross-boundary move (Jan 31 -> Feb 1)", () => {
  const { db, s, sam, samCal, refused } = start();
  s.write(1, { doc: "window/tab-jan", kind: "the-window", fields: { mode: "month", anchor: "2027-01-15" } });
  s.write(1, { doc: "window/tab-feb", kind: "the-window", fields: { mode: "month", anchor: "2027-02-15" } });

  // Window validation refusals.
  expect(
    refused(() =>
      s.write(1, {
        doc: "window/bad-cal",
        kind: "the-window",
        fields: { mode: "month", anchor: "2027-01-15", calendar: samCal },
      }),
    ),
  ).toBe("you cannot filter to that calendar");
  expect(
    refused(() =>
      s.write(1, { doc: "window/tab-jan", kind: "the-window", key: "tab-jan", fields: { calendar: samCal } }),
    ),
  ).toBe("you cannot filter to that calendar");
  expect(
    refused(() =>
      s.write(1, { doc: "window/bad/id", kind: "the-window", fields: { mode: "month", anchor: "2027-01-15" } }),
    ),
  ).toBe("a tab id needs words and no /");

  // Both tabs open live at once.
  const janOpen = s.open(1, "window/tab-jan");
  const febOpen = s.open(1, "window/tab-feb");
  const boundary = janOpen.find((t) => t.kind === "an-event" && t.fields!.title === "Leeds train")!;
  expect(boundary).toBeDefined();
  expect(febOpen.some((t) => t.kind === "an-event" && t.key === boundary.key)).toBe(false);
  // Multi-day event spanning Jan 29 -> Feb 2 shows in BOTH open tabs via interval overlap.
  const freeze = janOpen.find((t) => t.kind === "an-event" && t.fields!.title === "Month-end freeze")!;
  expect(freeze).toBeDefined();
  expect(febOpen.some((t) => t.kind === "an-event" && t.key === freeze.key)).toBe(true);

  // Move Jan 31 -> Feb 1: Tab Jan receives deletion (fields: null), Tab Feb receives insertion, in one write!
  const told = s.write(1, {
    doc: `event/${boundary.key}`,
    kind: "the-event",
    key: boundary.key,
    fields: { starts: "2027-02-01T10:00", ends: "2027-02-01T11:00" },
  });
  expect(told.filter((m) => m.doc === "window/tab-jan" && m.key === boundary.key)).toEqual([
    expect.objectContaining({ who: 1, doc: "window/tab-jan", kind: "an-event", key: boundary.key, fields: null }),
  ]);
  expect(told.filter((m) => m.doc === "window/tab-feb" && m.key === boundary.key)).toEqual([
    expect.objectContaining({
      who: 1,
      doc: "window/tab-feb",
      kind: "an-event",
      key: boundary.key,
      fields: expect.objectContaining({ starts: "2027-02-01T10:00" }),
    }),
  ]);
  expect(s.read(1, "window/tab-jan").some((t) => t.key === boundary.key)).toBe(false);
  expect(s.read(1, "window/tab-feb").some((t) => t.key === boundary.key)).toBe(true);

  // Event permission and validation checks (viewer cannot edit/delete; editor cannot move to uneditable calendar).
  const relEvent = db.query<{ id: number }, []>(`select id from event where calendar = 3 limit 1`).get()!.id;
  expect(
    refused(() =>
      s.write(sam, { doc: `event/${relEvent}`, kind: "the-event", key: relEvent, fields: { title: "Nope" } }),
    ),
  ).toBe("you cannot edit events on that calendar");
  expect(
    refused(() => s.write(sam, { doc: `event/${relEvent}`, kind: "the-event", key: relEvent, fields: null })),
  ).toBe("you cannot delete events on that calendar");
  expect(
    refused(() =>
      s.write(sam, { doc: `event/${boundary.key}`, kind: "the-event", key: boundary.key, fields: { calendar: 3 } }),
    ),
  ).toBe("you cannot move events into that calendar");
  // Collaborator cannot silently hide the owner's event by moving it into their own private calendar.
  expect(
    refused(() =>
      s.write(sam, {
        doc: `event/${boundary.key}`,
        kind: "the-event",
        key: boundary.key,
        fields: { calendar: samCal },
      }),
    ),
  ).toBe("you cannot move events out of the owner's reach");
  expect(
    refused(() =>
      s.write(sam, {
        doc: "window/sam-ev",
        kind: "an-event",
        fields: { calendar: 3, title: "Nope", starts: "2027-01-10T09:00", ends: "2027-01-10T10:00" },
      }),
    ),
  ).toBe("you cannot add events to that calendar");
  expect(
    refused(() =>
      s.write(1, {
        doc: `event/${boundary.key}`,
        kind: "the-event",
        key: boundary.key,
        fields: { starts: "2027-02-02T12:00", ends: "2027-02-02T11:00" },
      }),
    ),
  ).toBe("an event can't end before it starts");

  // Drag/resize write through `doc_window` moves an event while preserving notes, and refuses view-only calendars.
  s.write(sam, { doc: "window/sam-ev", kind: "the-window", fields: { mode: "month", anchor: "2027-02-15" } });
  const winMoved = s.write(sam, {
    doc: "window/sam-ev",
    kind: "an-event",
    key: boundary.key,
    fields: { starts: "2027-02-01T14:00", ends: "2027-02-01T15:30" },
  });
  expect(
    winMoved.some(
      (m) =>
        m.doc === "window/tab-feb" &&
        m.key === boundary.key &&
        (m.fields as { starts?: string } | null)?.starts === "2027-02-01T14:00",
    ),
  ).toBe(true);
  expect(s.read(1, `event/${boundary.key}`)[0]!.fields!.notes).toBe("Seats are booked.");
  s.write(sam, {
    doc: "window/sam-ev",
    kind: "the-window",
    key: "sam-ev",
    fields: { mode: "month", anchor: "2027-01-15" },
  });
  const samRelEvent = s.read(sam, "window/sam-ev").find((t) => t.kind === "an-event" && t.fields!.calendar === 3)!;
  expect(
    refused(() =>
      s.write(sam, {
        doc: "window/sam-ev",
        kind: "an-event",
        key: samRelEvent.key,
        fields: { starts: "2027-01-12T10:00", ends: "2027-01-12T11:00" },
      }),
    ),
  ).toBe("you cannot edit events on that calendar");

  // Search filter on Tab Jan does not alter Tab Feb; editing title triggers live match/unmatch on Tab Jan.
  s.write(1, { doc: "window/tab-jan", kind: "the-window", key: "tab-jan", fields: { mode: "week", q: "sync" } });
  expect(s.read(1, "window/tab-feb")[0]!.fields).toMatchObject({ mode: "month", q: "" });
  const syncA = s
    .read(1, "window/tab-jan")
    .find((t) => t.kind === "an-event" && String(t.fields!.title).includes("York sync"))!;
  const out = s.write(1, {
    doc: `event/${syncA.key}`,
    kind: "the-event",
    key: syncA.key,
    fields: { title: "Check-in" },
  });
  expect(out.some((m) => m.doc === "window/tab-jan" && m.key === syncA.key && m.fields === null)).toBe(true);
  // Impossible dates are refused in SQL (not stored as ghost events); real leap day 2028-02-29 is allowed.
  for (const bad of ["2027-02-31T10:00", "2027-01-05T24:00", "2027-13-01T09:00"]) {
    expect(
      refused(() =>
        s.write(1, {
          doc: "window/tab-jan",
          kind: "an-event",
          fields: { calendar: 2, title: "Bad", starts: bad, ends: bad },
        }),
      ),
    ).toBe("start time must be a real YYYY-MM-DDTHH:MM");
  }
  expect(
    refused(() =>
      s.write(1, { doc: "window/bad-anchor", kind: "the-window", fields: { mode: "month", anchor: "2027-02-31" } }),
    ),
  ).toBe("anchor must be a real YYYY-MM-DD");
  s.write(1, {
    doc: "window/tab-jan",
    kind: "an-event",
    fields: { calendar: 2, title: "Leap day", starts: "2028-02-29T10:00", ends: "2028-02-29T11:00" },
  });

  // Month grid covers neighbouring-month spill-over days (March 2027 includes Apr 1-4).
  s.write(1, { doc: "window/tab-mar", kind: "the-window", fields: { mode: "month", anchor: "2027-03-15" } });
  const mar = s.read(1, "window/tab-mar");
  expect(mar[0]!.fields).toMatchObject({ range_start: "2027-03-01T00:00", range_end: "2027-04-05T00:00" });
  expect(mar.some((t) => t.kind === "an-event" && String(t.fields!.starts).startsWith("2027-04-"))).toBe(true);

  // Ambiguous case-insensitive member names are refused unless `member` id is supplied.
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "sam" } });
  const samLower = db.query<{ id: number }, []>(`select id from member where name = 'sam'`).get()!.id;
  expect(
    refused(() =>
      s.write(1, { doc: "calendars", kind: "a-share", fields: { calendar: 1, name: "SAM", role: "view" } }),
    ),
  ).toBe("more than one member has that name");
  s.write(1, { doc: "calendars", kind: "a-share", fields: { calendar: 1, member: samLower, role: "view" } });
  expect(s.read(samLower, "calendars").some((t) => t.kind === "a-calendar" && t.key === 1)).toBe(true);

  // Stale tab_window rows older than 30 days are pruned when a new tab opens.
  db.run(
    `insert into tab_window (id, owner, mode, anchor, seen) values ('old-tab', 1, 'month', '2027-01-15', '2020-01-01T00:00:00Z')`,
  );
  s.write(1, { doc: "window/fresh-tab", kind: "the-window", fields: { mode: "month", anchor: "2027-01-15" } });
  expect(db.query(`select 1 from tab_window where id = 'old-tab'`).get()).toBeNull();

  // Deleting an event removes it from open windows.
  s.write(1, { doc: `event/${boundary.key}`, kind: "the-event", key: boundary.key, fields: null });
  expect(s.read(1, "window/tab-feb").some((t) => t.key === boundary.key)).toBe(false);
  // A page loaded again asks for the window it has, a day later or twice in one second: it is kept as it was left.
  s.write(1, { doc: "window/fresh-tab", kind: "the-window", key: "fresh-tab", fields: { mode: "week" } });
  db.run(`update tab_window set seen = strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day') where id = 'fresh-tab'`);
  for (let n = 0; n < 2; n++) {
    s.write(1, { doc: "window/fresh-tab", kind: "the-window", fields: { mode: "month", anchor: "2027-01-15" } });
    expect(
      db
        .query(
          `select mode, seen > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 hour') as seen from tab_window where id = 'fresh-tab'`,
        )
        .get(),
    ).toEqual({ mode: "week", seen: 1 });
  }
  // Deleting a tab window removes only the owner's tab.
  s.write(1, { doc: "window/tab-jan", kind: "the-window", key: "tab-jan", fields: null });
  expect(s.read(1, "window/tab-jan")).toEqual([]);
});

test("agenda keyset cursor paging ((starts, id) > (?, ?)) handles tied timestamps with zero duplicates or gaps", () => {
  const { db, s } = start();
  s.write(1, {
    doc: "window/agenda",
    kind: "the-window",
    fields: { mode: "agenda", anchor: "2027-01-15", page_size: 2 },
  });
  const seen: number[] = [];
  const cursors: [string, number][] = [];
  for (let page = 0; page < 5; page++) {
    const rows = s.read(1, "window/agenda");
    const win = rows.find((t) => t.kind === "the-window")!.fields!;
    const events = rows.filter((t) => t.kind === "an-event");
    expect(events.length).toBe(2);
    for (const ev of events) {
      expect(seen).not.toContain(Number(ev.key));
      seen.push(Number(ev.key));
    }
    expect(win.has_more).toBe(1);
    cursors.push([String(win.next_starts), Number(win.next_id)]);
    s.write(1, {
      doc: "window/agenda",
      kind: "the-window",
      key: "agenda",
      fields: { cursor_starts: win.next_starts, cursor_id: win.next_id },
    });
  }
  const expected = db
    .query<{ id: number }, []>(
      `select id from event where starts >= '2027-01-15T00:00' order by starts asc, id asc limit 10`,
    )
    .all()
    .map((r) => r.id);
  expect(seen).toEqual(expected);
  // Both tied `2027-01-15T14:00` events appear exactly once across the paged sequence.
  const tiedIds = db
    .query<{ id: number }, []>(`select id from event where starts = '2027-01-15T14:00' order by id asc`)
    .all()
    .map((r) => r.id);
  expect(tiedIds.length).toBeGreaterThanOrEqual(2);
  for (const id of tiedIds) expect(seen.filter((x) => x === id)).toEqual([id]);

  // Changing anchor or calendar resets the cursor back to page 1 automatically.
  s.write(1, { doc: "window/agenda", kind: "the-window", key: "agenda", fields: { anchor: "2027-02-01" } });
  expect(s.read(1, "window/agenda")[0]!.fields).toMatchObject({ cursor_starts: "", cursor_id: 0 });

  // Boundary checks: `page_size = 100` returns 100 rows with `has_more = 1`; end of data returns `has_more = 0`.
  s.write(1, {
    doc: "window/agenda100",
    kind: "the-window",
    fields: { mode: "agenda", anchor: "2027-01-15", page_size: 100 },
  });
  const p100 = s.read(1, "window/agenda100");
  expect(p100.filter((t) => t.kind === "an-event").length).toBe(100);
  expect(p100[0]!.fields!.has_more).toBe(1);
  s.write(1, {
    doc: "window/agenda-end",
    kind: "the-window",
    fields: { mode: "agenda", anchor: "2028-12-30", page_size: 25 },
  });
  const tail = s.read(1, "window/agenda-end");
  expect(tail[0]!.fields!.has_more).toBe(0);
  expect(tail.filter((t) => t.kind === "an-event").length).toBeGreaterThan(0);

  // Sparse member agenda query skips other members' events without failing.
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sparse" } });
  const sparse = db.query<{ id: number }, []>(`select id from member where name = 'Sparse'`).get()!.id;
  s.write(sparse, { doc: "calendars", kind: "a-calendar", fields: { name: "Solo", colour: 4 } });
  s.write(sparse, { doc: "window/sparse", kind: "the-window", fields: { mode: "agenda", anchor: "2027-01-15" } });
  expect(s.read(sparse, "window/sparse")[0]!.fields!.has_more).toBe(0);

  // Inspect EXPLAIN QUERY PLAN on the real `doc_window` view (via an isolated copy), not stand-in queries.
  const copy = Database.deserialize(db.serialize());
  try {
    expect(health(copy)).toContain("doc_event: one part");
    copy.run(`drop view asks; create view asks as select 1 who, 1 member`);
    const winPlan = copy
      .query<{ detail: string }, []>(
        `explain query plan select kind, key, fields, sort from doc_window where who = 1 and doc = 'window/agenda100'`,
      )
      .all()
      .map((r) => r.detail)
      .join("; ");
    expect(winPlan).toContain("event_calendar_starts_id");
    expect(winPlan).not.toContain("SCAN e2");
  } finally {
    copy.close();
  }
});
