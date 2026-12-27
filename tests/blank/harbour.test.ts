// The harbour, written into the blank page through the door from its files (`examples/assemblies/harbour/`),
// approved, and opened at /harbour in happy-dom against the real server, its weather fetched from a net of the
// test's own and fetched again as the test moves its clock: a member who hasn't set up its cells told so and sent to
// Needs, where its needs file sets them up; the crew coming aboard, a limit lowered by its slider, and the wind rising,
// each worked out by the cells, not the page; and a cell taken away staying away, said.
import { beforeAll, expect, test } from "bun:test";

import type { Net } from "../../src/features/compute/sources/credentials/safe-fetch.ts";
import { until } from "../dom.ts";
import { opened, reopened, started } from "./started.ts";

/** What Open-Meteo answers, with the wind as the test says: the next 48 hours fall from it by a knot an hour. */
let blowing = { wind: 12, gusts: 18, from: 270 };
let night = false;
let down = false;
const weather = () => ({
  current: {
    time: "2026-12-21T09:30",
    wind_speed_10m: blowing.wind,
    wind_gusts_10m: blowing.gusts,
    wind_direction_10m: blowing.from,
    is_day: night ? 0 : 1,
  },
  hourly: {
    time: Array.from(
      { length: 48 },
      (_, h) => `2026-12-${21 + Math.floor((h + 9) / 24)}T${String((h + 9) % 24).padStart(2, "0")}:00`,
    ),
    wind_speed_10m: Array.from({ length: 48 }, (_, h) => Math.max(0, blowing.wind - h)),
  },
});
const asked: string[] = [];
const net: Net = {
  lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
  fetch: (url, init) => {
    asked.push(`${init.headers.Host ?? url.host}${url.pathname}`);
    return Promise.resolve(down ? new Response("", { status: 500 }) : Response.json(weather()));
  },
};
/** What waits on the clock: a fetch's next turn. */
const due = new Set<() => void>();
const timers = {
  now: () => new Date("2026-12-21T09:30:00Z"),
  after: (_: number, run: () => void) => (due.add(run), () => void due.delete(run)),
};

const { db, s, at, approved, grow } = started("harbour", { compute: { net, timers } });
const $ = <T extends Element = HTMLElement>(q: string) => document.querySelector(q) as T;
const says = () => $("#says")?.textContent;
const why = () => $("#why")?.textContent;
/** One of my cells, as the server keeps it. */
const mine = (path: string) =>
  db
    .query<{ value: string | null; error: string | null }, [string]>(
      `select value, error from catboat_cell where member = 1 and path = ?`,
    )
    .get(path);

beforeAll(async () => {
  await approved(await grow("harbour"));
  await s.write(1, { doc: "members", kind: "a-member", key: 1, fields: { name: "Peter" } });
  db.run(`insert into member (id, name, inviter) values (2, 'Ben', 1)`);
  await opened(`${at}/harbour`);
});

test("opened for the first time, it says my cells aren't set up, and opens Needs to set them up", async () => {
  await until(() => document.querySelectorAll("#rows tr:not(.group)").length === 16, "the needs");
  expect([says(), $("#unset").hidden, $("#unset-is").textContent, $("#set-up").hidden]).toEqual([
    "Not set up yet",
    false,
    "The harbour is worked out by cells of yours, not set up yet: in Needs, at your avatar.",
    false,
  ]);
  expect(document.querySelectorAll("#rows tr.unset")).toHaveLength(16);
  expect(mine("harbour/max_wind")).toBeNull();
  // Set them up opens Needs, where Set up the rest sets up each as the harbour says it, cells before sources
  $("#set-up").click();
  const needs = $("#needs").shadowRoot!;
  expect(needs.querySelector<HTMLDialogElement>(`[part~="panel"]`)!.open).toBe(true);
  await until(() => !needs.querySelector<HTMLElement>("#add")!.hidden, "the rest to set up");
  needs.querySelector<HTMLElement>("#add")!.click();
  await until(() => $("#unset").hidden, "set up");
  expect(needs.querySelector<HTMLElement>("#add")!.hidden).toBe(true);
  needs.querySelector<HTMLDialogElement>(`[part~="panel"]`)!.close();
});

test("set up, with no one aboard, we stay ashore", async () => {
  await until(() => says() === "Stay ashore" && $("#scene .kn").textContent !== "No wind heard", "the answer");
  expect(why()).toBe("Two are needed aboard, and no one is.");
  expect(asked).toEqual(["api.open-meteo.com/v1/forecast"]);
  expect(JSON.parse(mine("harbour/max_wind")!.value!)).toBe(18);
  expect($("#scene .kn").textContent).toBe("12 knots");
  expect($("#scene .gusts").textContent).toBe("gusts 18 · from W");
  expect($("#scene .flag").getAttribute("class")).toBe("flag stay");
  // staying ashore, her sail is furled on the boom; by day, the night's sky isn't drawn
  expect($("#scene svg").classList.contains("stowed")).toBe(true);
  expect($("#scene svg").classList.contains("night")).toBe(false);
  expect([...document.querySelectorAll("#sailors .who")].map((w) => w.textContent)).toEqual(["Peter (you)", "Ben"]);
  // each sailor in their member's colour, as everywhere in the app
  expect([...document.querySelectorAll("#sailors li")].map((li) => (li as HTMLElement).dataset.colour)).toEqual([
    "1",
    "2",
  ]);
  expect($("#heard").textContent).toStartWith("From Open-Meteo, heard at ");
  // the bag keeps the wind in the commit after the wind's own
  await until(() => $("#before-is").textContent === "Heard, every ten minutes: one reading so far", "one reading");
  // every cell worked out, by its kind, none in error
  expect(document.querySelectorAll("#rows tr:not(.group)")).toHaveLength(16);
  expect([...document.querySelectorAll("#rows .group")].map((g) => g.textContent?.split(":")[0])).toEqual([
    "Sources",
    "Yours, shared with everyone",
    "Formulas",
    "Kept by the bag",
  ]);
  // the bag's cell keeps the way it was made with, drawn as a line in Compute
  expect(
    db.query(`select type from catboat_cell where member = 1 and path = 'harbour/winds'`).get() as { type: string },
  ).toEqual({ type: "application/json; shows=line" });
  expect(document.querySelectorAll("#rows tr.error")).toHaveLength(0);
});

test("whether someone is aboard is theirs alone to say", async () => {
  await expect(s.write(1, { doc: "crew", kind: "a-sailor", key: 2, fields: { aboard: 1 } })).rejects.toThrow(
    "only they say whether they are aboard",
  );
});

test("the crew coming aboard, two of us, the wind under my limit: we sail", async () => {
  $<HTMLInputElement>("#aboard").checked = true;
  $("#aboard").dispatchEvent(new Event("change", { bubbles: true }));
  await until(() => why() === "Two are needed aboard, and only one is.", "me aboard");
  expect($("#scene .aboard .person.me")).not.toBeNull();
  // Ben aboard, and not a word of how much wind he'll sail in: mine alone doesn't answer for both
  await s.write(2, { doc: "crew", kind: "a-sailor", key: 2, fields: { aboard: 1 } });
  await until(() => why() === "Waiting to hear the most wind Ben will sail in.", "Ben's limit, asked for");
  expect([says(), $("#verdict").dataset.go, $("#scene .flag").getAttribute("class")]).toEqual([
    "Listening for the wind…",
    "",
    "flag none",
  ]);
  // on his own page, his limit set up from Needs: he'll sail in more than I will. Mine is mine alone: he isn't offered it
  // in place of his own
  expect((await s.open(2, "needs")).find((n) => n.key === "harbour/max_wind")!.fields!.shared).toEqual([]);
  s.close(2, ["needs"]);
  await s.write(2, { doc: "needs", kind: "a-need", key: "harbour/max_wind", fields: { use: "mine" } });
  await s.write(2, { doc: "cells", kind: "a-cell", key: "harbour/max_wind", fields: { json: "22" } });
  await until(() => says() === "We sail", "we sail");
  expect(why()).toBe("12 knots, within Peter's 18.");
  expect($("#verdict").dataset.go).toBe("true");
  expect($("#scene .flag").getAttribute("class")).toBe("flag go");
  expect($("#scene svg").classList.contains("stowed")).toBe(false);
  expect([...document.querySelectorAll("#sailors .kn")].map((k) => k.textContent)).toEqual(["18 kn", "22 kn"]);
});

test("my limit lowered by its slider: over it, we stay, and the forecast says when it's fair again", async () => {
  $<HTMLInputElement>("#limit").value = "10";
  $("#limit").dispatchEvent(new Event("change", { bubbles: true }));
  await until(() => says() === "Stay ashore", "over my limit");
  expect(why()).toBe("12 knots is over Peter's 10. Fair again from 11:00.");
  expect($("#chart .limit-is").textContent).toBe("10 kn");
  expect($("#sailors .cautious .who").textContent).toBe("Peter (you)");
});

test("the wind rising, fetched again: what was heard is kept, and drawn before now", async () => {
  blowing = { wind: 24, gusts: 31, from: 90 };
  for (const run of [...due]) {
    due.delete(run);
    run();
  }
  // the bag keeps what it heard in the commit after the wind's own
  await until(() => mine("harbour/winds")?.value === "[12,24]", "the wind kept");
  await until(() => $("#scene .kn").textContent === "24 knots", "the new wind");
  expect(why()).toBe("24 knots is over Peter's 10. Fair again from 23:00.");
  // from the east, the boat heels, and the flag streams, the other way
  expect($("#scene svg").classList.contains("west")).toBe(true);
  // the page hears the bag's cell in its own commit: two readings, a line between them
  await until(() => /^M\S+ \S+ L/.test($("#chart .before").getAttribute("d") ?? ""), "the line heard");
});

test("the wind not heard again: the page doesn't say we sail, and says what the last answer was, until it is", async () => {
  const again = () => {
    for (const run of [...due]) {
      due.delete(run);
      run();
    }
  };
  const limit = (json: string) =>
    s.write(1, { doc: "cells", kind: "a-cell", key: "harbour/max_wind", fields: { json } });
  const flag = () => $("#scene .flag").getAttribute("class");
  await limit("30");
  await s.write(2, { doc: "cells", kind: "a-cell", key: "harbour/max_wind", fields: { json: "30" } });
  await until(() => flag() === "flag go", "we sail");
  const reason = why();
  const old = ["We can't say", `The last answer was to sail: ${reason}`, "flag none", ""];
  down = true;
  again();
  await until(() => !$("#late").hidden, "not heard");
  expect($("#late").textContent).toBe("Not up to date: sources/harbour-weather: api.open-meteo.com answered 500");
  expect($("#heard").textContent).toStartWith("From Open-Meteo, heard at ");
  const shown = () => [says(), why(), flag(), $("#verdict").dataset.go];
  expect(shown()).toEqual(old);
  down = false;
  again();
  await until(() => $("#late").hidden, "heard again");
  expect(shown()).toEqual(["We sail", reason, "flag go", "true"]);
  // nor for a formula of mine that can't be worked out, which keeps the answer it had
  const verdict = (formula: string) =>
    s.write(1, { doc: "cells", kind: "a-cell", key: "harbour/verdict", fields: { formula } });
  const { formula } = db
    .query<{ formula: string }, []>(`select formula from catboat_cell where member = 1 and path = 'harbour/verdict'`)
    .get()!;
  await verdict("({./wind}).bogus()");
  await until(() => !$("#late").hidden, "an error, said");
  expect(shown()).toEqual(old);
  // and what a formula says is all that is said: the page adds nothing of its own
  await verdict("{ go: false, why: 'Wait for daylight.' }");
  await until(() => why() === "Wait for daylight.", "my own rule");
  expect([says(), flag()]).toEqual(["Stay ashore", "flag stay"]);
  await verdict(formula);
  await limit("10");
  await until(() => why() === "24 knots is over Peter's 10. Fair again from 23:00.", "as it was");
});

test("at night the night is drawn; and the page opened again keeps what I made mine", async () => {
  night = true;
  for (const run of [...due]) {
    due.delete(run);
    run();
  }
  await until(() => $("#scene svg").classList.contains("night"), "night");
  // a cell I took away stays away, and my limit stays mine: the page sets nothing up, and says what isn't
  await s.write(1, { doc: "cells", kind: "a-cell", key: "harbour/next", fields: null });
  expect(mine("harbour/next")).toBeNull();
  const again = document.createElement("harbour-page");
  $("harbour-page").replaceWith(again);
  await until(() => says() === "Stay ashore", "the page again");
  await until(() => !$("#unset").hidden, "what isn't set up");
  expect($("#unset-is").textContent).toBe("One of the harbour's cells isn't set up yet: in Needs, at your avatar.");
  expect(document.querySelectorAll("#rows tr.unset")).toHaveLength(1);
  expect(mine("harbour/next")).toBeNull();
  expect(JSON.parse(mine("harbour/max_wind")!.value!)).toBe(10);
});

test("the weather heard from Ben's in place of my own: the cell I keep reads his, and the workings say so", async () => {
  // Ben shares what his source hears; I take mine away, and use his where I keep the weather already
  await s.write(2, {
    doc: "cells",
    kind: "a-cell",
    fields: { name: "harbour/weather", json: mine("harbour/weather")!.value, shared: ["*"] },
  });
  await s.write(1, { doc: "cells", kind: "a-cell", key: "sources/harbour-weather", fields: null });
  await s.write(1, { doc: "needs", kind: "a-need", key: "sources/harbour-weather", fields: { use: 2 } });
  expect(db.query(`select formula from catboat_cell where member = 1 and path = 'harbour/weather'`).get()).toEqual({
    formula: "{/2/harbour/weather}",
  });
  const row = (key: string) =>
    [...document.querySelectorAll("#rows tr")].find((tr) => tr.querySelector("th")?.textContent === key);
  // no source of mine: the cell it fed, reading Ben's, from the crew
  await until(() => row("harbour/weather"), "the weather, from the crew");
  expect(row("sources/harbour-weather")).toBeUndefined();
  const theirs = row("harbour/weather")!;
  expect([
    theirs.closest("tbody")!.querySelector(".group th")!.textContent,
    theirs.querySelector("code")!.textContent,
    theirs.querySelector(".is")!.textContent,
    theirs.classList.contains("unset"),
  ]).toEqual([
    "From the crew: a cell of yours reading one of theirs, which the server runs for them",
    "{/2/harbour/weather}",
    "Ben's",
    false,
  ]);
  // my formula keeps no time: the page says when it was heard for Ben, from his cell
  const at = db
    .query<{ at: string }, []>(`select at from catboat_cell where member = 2 and path = 'harbour/weather'`)
    .get()!.at;
  const heard = new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  await until(() => $("#heard").textContent.includes("for Ben"), "heard for Ben");
  expect($("#heard").textContent).toBe(`From Open-Meteo, heard for Ben at ${heard}, by the server, page open or not.`);
});

test("opened at an address the app has no page for, as Blank says its own, it leads to the page there is", async () => {
  expect($("#start-pages").hidden).toBe(true);
  await reopened(`${at}/`);
  await until(() => !$("#start-pages").hidden, "where there is a page");
  expect([...document.querySelectorAll("#start-pages a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
    ["/harbour", "/harbour"],
  ]);
  expect($("#start").hidden).toBe(true);
});
