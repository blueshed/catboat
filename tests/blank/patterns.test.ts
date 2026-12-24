// The eight patterns (`examples/assemblies/patterns/`), each written into one blank page through its door as an
// assembly of its own, tried, and approved by the first member, as a person approves one on their page; then each
// one's rules, written as Peter and Sam, and what each is told; and chat's page in happy-dom, a room joined and
// something said in it.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import { callTool } from "../../examples/assemblies/as-code.ts";
import { assembly, PATTERNS, write } from "../../examples/assemblies/patterns.ts";
import { blank } from "../../examples/blank/server.ts";
import { browser, enter, leave, part, states, type, until } from "../dom.ts";

const dir = `${tmpdir()}/catboat-blank-patterns-${process.pid}`;
const { db, server, s, writer } = blank(`${dir}.sqlite`, { port: 0, root: "foo", store: folder(dir) });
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
const tested = (key: number) =>
  db.query<{ tested: string }, [number]>(`select tested from catboat_assembly where id = ?`).get(key);

beforeAll(async () => {
  for (const name of PATTERNS) {
    const { key } = (JSON.parse(await write(`${at}${writer}`, name)) as { key: number }[])[0]!;
    await until(() => tested(key)?.tested, `${name} tested`);
    expect(tested(key)!.tested).toStartWith("It runs on a copy of the store, and a start after it. No row is lost.");
    // each written and approved in turn, on the app as it is
    const { version } = s.read(1, "assemblies").find((t) => t.key === key)!.fields as { version: number };
    s.write(1, { doc: "assemblies", kind: "an-assembly", key, fields: { approve: { draft: 1, version } } });
  }
  s.close(1, ["assemblies"]);
  s.write(1, { doc: "members", kind: "a-member", key: 1, fields: { name: "Peter" } });
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  sam = db.query<{ id: number }, []>(`select id from member where name = 'Sam'`).get()!.id;
});
afterAll(async () => {
  await leave();
  await server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
  for (const end of ["", "-wal", "-shm"]) rmSync(`${dir}.sqlite${end}`, { force: true });
});

test("each stands beside the others, and what an agent is told has the words of all eight", async () => {
  const live = db.query<{ name: string }, []>(`select name from catboat_assembly_live`).all();
  for (const name of PATTERNS) expect(live.map((l) => l.name)).toContain(`${name}.sql`);
  const told = s.read(1, "instructions").map((t) => t.key);
  expect(told).toEqual([...PATTERNS]);
  // written again, a pattern's words take the place of its own, beside the rest
  const again = await assembly(
    "chat",
    db
      .query<{ code: string }, []>(
        `select code from catboat_assembly_code c
    join catboat_assembly_live l on l.assembly = c.assembly and l.name = c.name where c.name = 'instructions.sql'`,
      )
      .get()!.code,
  );
  expect(again.code["instructions.sql"].match(/'a-word'/g)).toHaveLength(8);
  expect(await write(`${at}${writer}`, "calendar").catch((e: Error) => e.message)).toBe(
    "say one of chat, inbox, poll, board, bookings, reminders, search, dungeon",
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
  // impossible calendar dates and invalid wall times (including 24:00, 24:30, seconds, empty, null/omitted) are refused on insert and update (todo 291, review 057)
  for (const [fields, expected] of [
    [{ starts: "2026-02-30T10:00", ends: "2026-03-01T11:00" }, "a booking starts at a day and a time"],
    [{ starts: "2026-02-29T10:00", ends: "2026-03-01T11:00" }, "a booking starts at a day and a time"],
    [{ starts: "2026-04-31T10:00", ends: "2026-05-01T11:00" }, "a booking starts at a day and a time"],
    [{ starts: "2026-05-01T24:00", ends: "2026-05-02T11:00" }, "a booking starts at a day and a time"],
    [{ starts: "2026-05-01T24:30", ends: "2026-05-02T11:00" }, "a booking starts at a day and a time"],
    [{ starts: "2026-05-01T25:00", ends: "2026-05-02T11:00" }, "a booking starts at a day and a time"],
    [{ starts: "2026-05-01T10:00:00", ends: "2026-05-01T11:00" }, "a booking starts at a day and a time"],
    [{ starts: "", ends: "2026-05-01T11:00" }, "a booking starts at a day and a time"],
    [{ ends: "2026-05-01T11:00" }, "a booking starts at a day and a time"],
    [{ starts: "2026-05-01T10:00", ends: "2026-02-30T11:00" }, "a booking ends at a day and a time"],
    [{ starts: "2026-05-01T10:00", ends: "2026-05-01T24:00" }, "a booking ends at a day and a time"],
    [{ starts: "2026-05-01T10:00", ends: "2026-05-01T24:30" }, "a booking ends at a day and a time"],
    [{ starts: "2026-05-01T10:00", ends: "2026-05-01T24:60" }, "a booking ends at a day and a time"],
    [{ starts: "2026-05-01T10:00", ends: "2026-05-01T11:00:00" }, "a booking ends at a day and a time"],
    [{ starts: "2026-05-01T10:00", ends: "" }, "a booking ends at a day and a time"],
    [{ starts: "2026-05-01T10:00" }, "a booking ends at a day and a time"],
  ] as const)
    expect(as(sam, "space/1", "a-booking", fields)).toBe(expected);
  // direct table inserts also refuse invalid months (strftime NULL) and 24:00/24:30 via null-safe CHECK
  for (const [starts, ends] of [
    ["2026-13-01T10:00", "2026-13-01T11:00"],
    ["2026-05-01T24:00", "2026-05-02T01:00"],
    ["2026-05-01T10:00", "2026-05-01T24:30"],
  ] as const)
    expect(() => db.run(`insert into booking (space, by, starts, ends) values (1, 1, ?, ?)`, [starts, ends])).toThrow();
  const clash = () => read(1, "space/1", "a-booking").map((b) => [b.fields!.by, b.fields!.clash, b.fields!.mine]);
  expect(clash()).toEqual([
    ["Peter", 1, 1],
    ["Sam", 1, 0],
  ]);
  const mine = read(1, "space/1", "a-booking")[0]!.key as number;
  expect(as(sam, "space/1", "a-booking", null, mine)).toBe("only who booked it takes it away");
  expect(as(sam, "space/1", "a-booking", { starts: "2027-01-05T09:00" }, mine)).toBe("only who booked it moves it");
  expect(as(1, "space/1", "a-booking", { starts: "2026-02-30T09:00", ends: "2026-03-01T10:00" }, mine)).toBe(
    "a booking starts at a day and a time",
  );
  expect(as(1, "space/1", "a-booking", { starts: "2026-05-01T24:00", ends: "2026-05-02T10:00" }, mine)).toBe(
    "a booking starts at a day and a time",
  );
  expect(as(1, "space/1", "a-booking", { starts: null }, mine)).toBe("a booking starts at a day and a time");
  expect(as(1, "space/1", "a-booking", { starts: "2026-04-30T09:00", ends: "2026-04-31T10:00" }, mine)).toBe(
    "a booking ends at a day and a time",
  );
  expect(as(1, "space/1", "a-booking", { starts: "2026-05-01T09:00", ends: "2026-05-01T24:30" }, mine)).toBe(
    "a booking ends at a day and a time",
  );
  expect(as(1, "space/1", "a-booking", { ends: null }, mine)).toBe("a booking ends at a day and a time");
  // real leap-year date (2028-02-29) is accepted
  expect(as(1, "space/1", "a-booking", { starts: "2028-02-29T09:00", ends: "2028-02-29T10:00" }, mine)).toBe("");
  // moved after Sam's, it stands after it, and neither clashes
  expect(as(1, "space/1", "a-booking", { starts: "2027-01-05T09:00", ends: "2027-01-05T10:00" }, mine)).toBe("");
  expect(clash()).toEqual([
    ["Sam", 0, 0],
    ["Peter", 0, 1],
  ]);
  expect(read(1, "spaces", "a-space")[0]!.fields).toEqual({ name: "Meeting room", bookings: 2 });
});

test("Stage 9 (todo 290): adding a pattern preserves restricted instruction branches and refuses unsupported instructions.sql", async () => {
  const { Database } = await import("bun:sqlite");
  const { mergeInstructions, words } = await import("../../examples/assemblies/as-code.ts");
  // what is said on either store is read back
  for (const object of ["json_object", "jsonb_build_object"] as const)
    expect(words(mergeInstructions("", "chat", "Chat's words", object))).toEqual([["chat", "Chat's words"]]);
  const restricted = `
    -- restricted instructions
    create view doc_instructions (who, doc, kind, key, fields) as
    select a.who, 'instructions', 'a-word', 'secret', json_object('text', 'Owner only: union all inside string')
      from asks a where a.member = 1
    union all
    select a.who, 'instructions', 'a-word', 'public', json_object('text', 'Everyone sees this')
      from asks a;`;
  const merged = (await assembly("chat", restricted)).code["instructions.sql"];
  // Verify on a live SQLite DB with two members (1 and 2) that member 2 NEVER sees the restricted branch!
  const testDb = new Database(":memory:");
  testDb.run(`create table asks (who integer, member integer); insert into asks values (1, 1), (2, 2);`);
  testDb.run(merged);
  const for1 = testDb
    .query<{ key: string }, []>(`select key from doc_instructions where who = 1`)
    .all()
    .map((r) => r.key);
  const for2 = testDb
    .query<{ key: string }, []>(`select key from doc_instructions where who = 2`)
    .all()
    .map((r) => r.key);
  expect([for1, for2]).toEqual([
    ["secret", "public", "chat"],
    ["public", "chat"],
  ]);
  // Re-merging chat replaces only unconditional generated chat (even with apostrophes) while keeping restricted branches intact
  const mergedAgain = mergeInstructions(merged, "chat", "Updated chat's words");
  const mergedThird = mergeInstructions(mergedAgain, "chat", "Third chat");
  testDb.run(`drop view doc_instructions; ${mergedThird}`);
  expect(
    testDb
      .query<{ key: string }, []>(`select key from doc_instructions where who = 2`)
      .all()
      .map((r) => r.key),
  ).toEqual(["public", "chat"]);

  // Review 057 finding 1: comments around a WHERE clause without trailing semicolon never swallow the restriction
  const commented = `
    create view doc_instructions (who, doc, kind, key, fields) as
    select who, 'instructions', 'a-word', 'private', '{}'
    from asks /* staff */ where who = 1 /* end */ -- trailing`;
  const mergedCommented = mergeInstructions(commented, "chat", "Chat words");
  testDb.run(`drop view doc_instructions; ${mergedCommented}`);
  expect([
    testDb
      .query<{ key: string }, []>(`select key from doc_instructions where who = 1`)
      .all()
      .map((r) => r.key),
    testDb
      .query<{ key: string }, []>(`select key from doc_instructions where who = 2`)
      .all()
      .map((r) => r.key),
  ]).toEqual([["private", "chat"], ["chat"]]);

  // Review 057 finding 3: computed key `'chat' || '-private'` is NOT misidentified as `chat` and stays intact
  const computed = `
    create view doc_instructions (who, doc, kind, key, fields) as
    select a.who, 'instructions', 'a-word', 'chat' || '-private', json_object('text', 'staff')
      from asks a where a.who = 1;`;
  const mergedComputed = mergeInstructions(computed, "chat", "Everyone chat");
  testDb.run(`drop view doc_instructions; ${mergedComputed}`);
  expect([
    testDb
      .query<{ key: string }, []>(`select key from doc_instructions where who = 1`)
      .all()
      .map((r) => r.key),
    testDb
      .query<{ key: string }, []>(`select key from doc_instructions where who = 2`)
      .all()
      .map((r) => r.key),
  ]).toEqual([["chat-private", "chat"], ["chat"]]);
  testDb.close();

  // Review 057 finding 3 & Review 060 finding 2 (Astra + Opus): same-name restricted/custom branches are refused in every SQL shape
  for (const shape of [
    `select a.who, 'instructions', 'a-word', 'chat', json_object('text', 'Staff chat') from asks a where a.who = 1
     union all
     select a.who, 'instructions', 'a-word', 'chat', json_object('text', 'Guest chat') from asks a where a.who = 2;`,
    `select who, 'instructions', 'a-word', /* staff */ 'chat', json_object('text', 'staff') from asks where who = 1`,
    `select who, 'instructions', 'a-word', -- staff
     'chat', json_object('text', 'staff') from asks where who = 1`,
    `select coalesce(a.who, 0), 'instructions', 'a-word', 'chat', json_object('text', 'staff') from asks a where a.who = 1`,
    `select a.who as who, 'instructions' as doc, 'a-word' as kind, 'chat' as key, json_object('text', 'staff') as fields from asks a where a.who = 1`,
    `select distinct a.who, 'instructions', 'a-word', 'chat' key, json_object('text', 'staff') from asks a where a.who = 1`,
    `select a.who, 'instructions', 'a-word', (('chat')), json_object('text', 'staff') from asks a where a.who = 1`,
    `select a.who, 'instructions', 'a-word', 'chat' as 'key', json_object('text', 'staff') from asks a where a.who = 1`,
    `select a.who, 'instructions', 'a-word', "chat", json_object('text', 'staff') from asks a where a.who = 1`,
    `select a.who, 'instructions', 'a-word', 'chat' collate nocase, json_object('text', 'staff') from asks a where a.who = 1`,
    `select a.who, 'instructions', 'a-word', ('chat' collate nocase), json_object('text', 'staff') from asks a where a.who = 1`,
    `select a.who, 'instructions', 'a-word', cast('chat' as text), json_object('text', 'staff') from asks a where a.who = 1`,
    `select a.who, 'instructions', 'a-word', 'chat' [key], json_object('text', 'staff') from asks a where a.who = 1`,
  ]) {
    expect(() =>
      mergeInstructions(`create view doc_instructions (who, doc, kind, key, fields) as ${shape}`, "chat", "All"),
    ).toThrow("custom or restricted branch for chat");
  }
  // Computed key wrapped in separate parens `('chat') || ('-x')` stays intact; <4-column branch stays intact
  expect(
    mergeInstructions(
      `create view doc_instructions (who, doc, kind, key, fields) as select a.who, 'instructions', 'a-word', ('chat') || ('-x'), '{}' from asks a where a.who = 1`,
      "chat",
      "All",
    ),
  ).toContain("('chat') || ('-x')");
  expect(
    mergeInstructions(
      `create view doc_instructions (who, doc, kind, key, fields) as select 1 /* end */`,
      "chat",
      "All",
    ),
  ).toContain("select 1");

  // Quoted identifiers with doubled quotes and comment-only SQL are handled cleanly; unclosed tokens are refused
  const withIdent = mergeInstructions(
    `create view doc_instructions (who, doc, kind, key, fields) as select "a""b".who, 'instructions', 'a-word', 'custom', '{}' from asks "a""b" where "a""b".who = 1;`,
    "chat",
    "x",
  );
  expect(withIdent).toContain(`"a""b".who = 1`);
  expect(mergeInstructions("/* empty */ -- none", "chat", "x")).toContain("'chat'");
  expect(() => mergeInstructions("select 'unclosed", "chat", "x")).toThrow("never closed");
  expect(() => mergeInstructions("/* unclosed comment", "chat", "x")).toThrow("never closed");

  // Unsupported / multi-statement instructions.sql is refused explicitly rather than stripping conditions
  expect(() => mergeInstructions("select 1;", "chat", "x")).toThrow("not a single `create view doc_instructions");
  expect(() =>
    mergeInstructions(
      "create view doc_instructions (who, doc, kind, key, fields) as select 1; create view other as select 2;",
      "chat",
      "x",
    ),
  ).toThrow("multiple statements");
  expect(() =>
    mergeInstructions("create view doc_instructions (who, doc, kind, key, fields) as values (1,2,3,4,5);", "chat", "x"),
  ).toThrow("unsupported branch");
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

test("dungeon: a hero each, who sees what is near and steps a square at a time; an agent is its master, and sees all", () => {
  type Piece = { kind: string; key: number; fields: Record<string, number | string> };
  /** What stands on the board, as who sees it: each piece in the square that holds it. */
  const pieces = (who: number | string) =>
    s.read(who as number, "dungeon").flatMap((t) => (t.fields as { here?: Piece[] }).here ?? []);
  const mine = (who: number) => pieces(who).find((p) => p.fields.mine)!;
  const step = (who: number, dx: number, dy: number) => {
    const { key, fields } = mine(who);
    return as(who, "dungeon", "a-piece", { x: Number(fields.x) + dx, y: Number(fields.y) + dy }, key);
  };
  expect(read(1, "hero", "my-hero")[0]!.fields).toMatchObject({ in: 0 });
  expect(as(1, "hero", "a-hero", { sprite: "wizard" })).toBe("a hero is a knight, a ranger, a mage or a rogue");
  expect(as(1, "hero", "a-hero", { sprite: "knight" })).toBe("");
  expect(as(sam, "hero", "a-hero", { sprite: "mage" })).toBe("");
  expect(as(1, "hero", "a-hero", { sprite: "rogue" })).toBe("you are in already");
  expect(mine(1).fields).toMatchObject({ name: "Peter the Knight", x: 1, y: 1, hp: 22 });
  // what's near is lit; the goblin in the next chamber isn't said
  expect(read(1, "dungeon", "a-square").length).toBeLessThan(192);
  expect(pieces(1).some((p) => p.key === 101)).toBe(false);
  expect(step(1, 1, 1)).toBe("one step at a time, and not on the slant");
  expect(step(1, -1, 0)).toBe("a wall is in the way");
  expect(step(1, 1, 0)).toBe("someone stands there");
  expect(as(sam, "dungeon", "a-piece", { x: 1, y: 2 }, mine(1).key)).toBe("only your own hero moves at your word");
  for (const [dx, dy] of [
    [0, 1],
    [1, 0],
    [1, 0],
    [1, 0],
  ])
    expect(step(1, dx!, dy!)).toBe("");
  expect(step(1, 0, -1)).toBe("a torch stands there");
  expect(step(1, 1, 0)).toBe("the door is shut");
  expect(as(sam, "dungeon", "a-square", { open: 1 }, "5,2" as unknown as number)).toBe("stand beside it to open it");
  expect(as(1, "dungeon", "a-square", { open: 1 }, "5,2" as unknown as number)).toBe("");
  expect(step(1, 1, 0) + step(1, 1, 0)).toBe("");
  expect(pieces(1).find((p) => p.key === 101)?.fields).toMatchObject({ name: "Mossjaw Goblin", x: 7, y: 2 });
  expect(pieces(sam).some((p) => p.key === 101)).toBe(false);
  for (let i = 0; i < 5 && pieces(1).some((p) => p.key === 101); i++)
    expect(as(1, "dungeon", "a-blow", { at: 101 })).toBe("");
  expect(read(1, "hero", "my-hero")[0]!.fields).toMatchObject({ gold: 25, chamber: "Mossy Cistern" });
  expect(as(1, "dungeon", "a-blow", { at: 101 })).toBe("strike a monster beside you");
  // the master: every square and piece, the unseen traps too; no hero; says a word to one person alone
  const agent = `agent/${db.query<{ id: number }, []>(`select id from catboat_link where label is not null`).get()!.id}`;
  expect(pieces(agent).filter((p) => p.fields.what === "trap")).toHaveLength(2);
  expect(as(agent as unknown as number, "hero", "a-hero", { sprite: "knight" })).toBe(
    "an agent is the game's master, with no hero of its own",
  );
  expect(as(agent as unknown as number, "tale", "a-line", { text: "footsteps behind you", to: sam })).toBe("");
  expect(as(sam, "tale", "a-line", { text: "who's there?", to: 1 })).toBe(
    "only the master says something to one person alone",
  );
  expect(as(sam, "tale", "a-line", { text: "I hide behind the pillar", whisper: 1 })).toBe("");
  expect(as(agent as unknown as number, "tale", "a-line", { text: "boo", whisper: 1 })).toBe(
    "the master whispers to one person, by `to`",
  );
  const heard = (who: number) => read(who, "tale", "a-line").map((l) => l.fields!.text);
  expect(heard(sam).slice(0, 2)).toEqual([
    "Sam, to the master: I hide behind the pillar",
    "The master: footsteps behind you",
  ]);
  expect(read(agent as unknown as number, "tale", "a-line")[0]!.fields).toMatchObject({
    text: "Sam, to the master: I hide behind the pillar",
    whisper: 1,
  });
  expect(heard(1)).not.toContain("The master: footsteps behind you");
  expect(heard(1)).not.toContain("Sam, to the master: I hide behind the pillar");
  // begun again: as it started, each hero at the stairs, the goblin back
  expect(as(sam, "tale", "a-start", {})).toBe("");
  expect(mine(1).fields).toMatchObject({ x: 1, y: 1, hp: 22 });
  expect(pieces(agent).some((p) => p.key === 101)).toBe(true);
  expect(heard(1)).toEqual(["The dungeon begins again."]);
  // the vault's chest is locked: where the key is, is said; with it, it opens; a rogue picks the lock
  const master = agent as unknown as number;
  const place = (key: number, x: number, y: number) => {
    const { fields } = pieces(agent).find((p) => p.key === key)!;
    return as(master, "dungeon", "a-piece", { ...fields, x, y }, key);
  };
  const chest = "14,1" as unknown as number;
  expect(place(mine(1).key, 13, 1)).toBe("");
  expect(as(1, "dungeon", "a-square", { open: 1 }, chest)).toBe(
    "it is locked: the Brass Vault Key lies somewhere in the Sunken Crypt, or a rogue can pick the lock",
  );
  expect(place(109, 13, 2) + step(1, 0, 1) + step(1, 0, -1)).toBe("");
  expect(as(1, "dungeon", "a-square", { open: 1 }, chest)).toBe("");
  expect(heard(1)[0]).toBe("Peter the Knight unlocks the chest: 100 gold, and a restorative draught (+5).");
  expect(read(1, "hero", "my-hero")[0]!.fields).toMatchObject({ keys: 0, gold: 100 });
  expect(as(1, "dungeon", "a-square", { open: 1 }, chest)).toBe("it is open already");
  expect(as(sam, "tale", "a-start", {}) + as(1, "members", "a-member", { name: "Oskar" })).toBe("");
  const oskar = db.query<{ id: number }, []>(`select id from member where name = 'Oskar'`).get()!.id;
  expect(as(oskar, "hero", "a-hero", { sprite: "rogue" }) + place(mine(oskar).key, 13, 1)).toBe("");
  expect(as(oskar, "dungeon", "a-square", { open: 1 }, chest)).toBe("");
  expect(heard(oskar)[0]).toBe(
    "Oskar the Rogue picks the lock of the chest: 100 gold, and a restorative draught (+5).",
  );
  // a roll says what it rolled, a 20 and a 1 as what they are
  expect(as(oskar, "tale", "a-roll", {})).toBe("");
  expect(read(oskar, "tale", "a-line")[0]!.fields).toMatchObject({ tone: "roll" });
  expect(String(read(oskar, "tale", "a-line")[0]!.fields!.text)).toMatch(
    /^Oskar rolls a d20: (\d+\.|20, a natural 20!|1, a fumble!)$/,
  );
  // what the master writes is checked as a person's is, and refused in words (review 026)
  expect(as(master, "dungeon", "a-hand", { at: mine(oskar).key })).toBe(
    "the master heals a hero by writing their hp, not with a hand",
  );
  expect(as(master, "tale", "a-line", { text: "psst", to: 999 })).toBe(
    "nobody here has that id: `to` is a member's id, from `members`",
  );
  expect(place(101, 99, 99)).toBe("that is off the board: x is 0 to 15, y 0 to 11");
  expect(as(master, "dungeon", "a-piece", { hp: null }, 101)).toBe(
    "a piece always has its x, y, hp and unseen: write a number, not nothing",
  );
  expect(as(master, "dungeon", "a-square", { open: null }, "5,2" as unknown as number)).toBe(
    "a square is always open or shut, locked or not: write 0 or 1, not nothing",
  );
  expect(as(master, "dungeon", "a-square", { open: 0 }, "5,2" as unknown as number)).toBe("nothing changed");
  const spider = { what: "monster", name: "Cave Spider", sprite: "spider", hp: 6, atk: 2 };
  expect(as(master, "dungeon", "a-piece", { ...spider, x: 4, y: 3 })).toBe(
    "put it on an open square, where nothing stands",
  );
  expect(as(master, "dungeon", "a-piece", { ...spider, sprite: "wizard", x: 3, y: 3 })).toBe(
    "a sprite is goblin, skeleton, slime, dragon, ghost, spider, potion, key or trap",
  );
  // a hero the master puts somewhere sees where they are
  const seen = () => Number(read(oskar, "hero", "my-hero")[0]!.fields!.explored);
  const before = seen();
  expect(place(mine(oskar).key, 12, 9)).toBe("");
  expect(seen()).toBeGreaterThan(before);
  // as many heroes as people: beginning again has a place for each, past the hall
  for (let i = 0; i < 14; i++) expect(as(1, "members", "a-member", { name: `Guest ${i}` })).toBe("");
  for (const { id } of db.query<{ id: number }, []>(`select id from member where name like 'Guest %'`).all())
    expect(as(id, "hero", "a-hero", { sprite: "ranger" })).toBe("");
  expect(as(sam, "tale", "a-start", {})).toBe("");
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
  expect($("#here").hasAttribute("doc")).toBe(false);
  const kitchen = $(`#list > a-room[key="1"]`);
  expect(part(kitchen, "join").textContent).toBe("Leave");
  expect(part<HTMLAnchorElement>(kitchen, "open").getAttribute("href")).toBe("#/room/1");
  as(1, "rooms", "a-room", { in: 0 }, 1);
  await until(() => part(kitchen, "join").textContent === "Join", "out of the kitchen");
  expect(part<HTMLAnchorElement>(kitchen, "open").hasAttribute("href")).toBe(false);
  part(kitchen, "join").click();
  await until(() => kitchen.getAttribute("data-in") === "1", "in again");
  location.hash = "#/room/1";
  await until(() => $("#here > the-room"), "the kitchen open");
  expect($("#here").getAttribute("doc")).toBe("room/1");
  expect(part($("#here > the-room"), "words").textContent).toBe("Kitchen");
  type($("#say") as HTMLInputElement, "Who's cooking?");
  const said = () =>
    [...document.querySelectorAll("#here > a-message")].find((m) => m.getAttribute("data-text") === "Who's cooking?");
  await until(said, "said");
  expect([...document.querySelectorAll("#here > a-message")].at(-1)).toBe(said());
  expect(part(said(), "words").textContent).toBe("Who's cooking?");
  expect(part(said(), "by").textContent).toBe("Peter");
  expect(($("#say") as HTMLInputElement).value).toBe("");
  type($("#new-room") as HTMLInputElement, "Garden");
  await until(() => document.querySelectorAll("#list > a-room").length === 3, "the garden");
});

test("a sample written by a link that has ended says to copy it again, and one refused, or not answered, says why", async () => {
  for (const wrong of ["/mcp/ended", "/not/a/door", "/"])
    await expect(write(`${at}${wrong}`, "chat")).rejects.toThrow("copy your agent's link again");
  await expect(callTool(`${at}${writer}`, "read_doc", { doc: "nowhere" })).rejects.toThrow("no doc called nowhere");
  const error = { code: -32603, message: "the database is away" };
  const ill = Bun.serve({ port: 0, fetch: () => Response.json({ jsonrpc: "2.0", id: 1, error }, { status: 503 }) });
  try {
    await expect(callTool(ill.url.href, "read_doc", { doc: "notes" })).rejects.toThrow("the database is away");
  } finally {
    await ill.stop(true);
  }
});
