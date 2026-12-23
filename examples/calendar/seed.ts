// What Calendar starts with (todo 306): three calendars of Root's (Personal, Work, Releases) and some 3,500 events, from two
// years ago to the end of next year: a week that repeats, with what comes every other week or every month among it, and a
// few of their own about the day it is first started.
import type { Database } from "bun:sqlite";

import { addDays, diffDays, isoDay, parseDay, today } from "./components/format.ts";

const PERSONAL = 1;
const WORK = 2;
const RELEASES = 3;

/** What a week holds: its day (0 is Monday), from, to, whose calendar, what, where, and in which weeks: every `every`th,
 * from the `from`th. */
type Weekly = [
  day: number,
  starts: string,
  ends: string,
  calendar: number,
  title: string,
  place: string,
  every?: number,
  from?: number,
];
const WEEK: Weekly[] = [
  [0, "09:30", "10:00", WORK, "Stand-up", "Remote"],
  [0, "11:00", "12:00", WORK, "Planning", "Room 3"],
  [0, "18:00", "19:00", PERSONAL, "Gym", "Harbour Sports"],
  [1, "10:00", "11:00", WORK, "Design crit", "Studio A"],
  [1, "14:00", "15:30", RELEASES, "Docs", ""],
  [1, "08:30", "09:15", PERSONAL, "Dentist", "Quay Street", 13, 2],
  [1, "19:00", "21:00", PERSONAL, "Choir", "St Mary's", 2],
  [2, "09:30", "10:00", WORK, "Stand-up", "Remote"],
  [2, "12:30", "13:15", PERSONAL, "Swim", "City Baths"],
  [2, "15:00", "16:00", WORK, "Client call", "Remote"],
  [3, "10:00", "11:30", WORK, "Backlog", "Room 3", 2],
  [3, "10:00", "11:00", WORK, "Retro", "Room 3", 2, 1],
  [3, "14:00", "15:00", RELEASES, "Dry run", "Remote"],
  [3, "18:00", "19:00", PERSONAL, "Gym", "Harbour Sports"],
  [4, "09:30", "10:00", WORK, "Stand-up", "Remote"],
  [4, "11:00", "12:00", RELEASES, "Release", "Remote"],
  [4, "15:00", "15:30", WORK, "Demo", "Studio A"],
  [4, "19:30", "22:00", PERSONAL, "Dinner out", "", 2, 1],
  [5, "09:00", "10:00", PERSONAL, "Parkrun", "Harbour Park"],
  [6, "13:00", "15:00", PERSONAL, "Family lunch", "Home"],
];

/** Days nobody works. */
const HOLIDAYS = ["01-01", "12-25", "12-26"];

/** The day of the week, from 0 for Monday. */
const weekday = (day: string) => (parseDay(day).getUTCDay() + 6) % 7;
/** That day, or the next one that is worked. */
const worked = (day: string): string =>
  weekday(day) > 4 || HOLIDAYS.includes(day.slice(5)) ? worked(addDays(day, 1)) : day;

export function seedCalendar(db: Database) {
  const now = today();
  const year = Number(now.slice(0, 4));
  const first = `${year - 2}-01-01`;
  const last = `${year + 1}-12-31`;
  db.transaction(() => {
    db.run(
      `insert into calendar (id, owner, name, colour) values
         (1, 1, 'Personal', 1),
         (2, 1, 'Work', 5),
         (3, 1, 'Releases', 3)`,
    );
    const put = db.query(
      `insert into event (calendar, title, starts, ends, location, notes) values (?, ?, ?, ?, ?, ?)`,
    );
    // the last day of this month and the start of the next, two at the same time, and two that run over days
    const wednesday = addDays(now, 2 - weekday(now));
    const end = isoDay(new Date(Date.UTC(year, Number(now.slice(5, 7)), 0)));
    const next = worked(addDays(end, 1));
    put.run(WORK, "Leeds train", `${end}T16:00`, `${end}T18:30`, "Platform 4", "Seats are booked.");
    put.run(WORK, "York sync", `${worked(now)}T14:00`, `${worked(now)}T15:00`, "Remote", "");
    put.run(WORK, "Hull sync", `${worked(now)}T14:00`, `${worked(now)}T15:00`, "Remote", "");
    put.run(RELEASES, "Go or no-go", `${next}T14:00`, `${next}T15:00`, "Remote", "");
    put.run(
      PERSONAL,
      "Mum to stay",
      `${wednesday}T09:00`,
      `${addDays(wednesday, 2)}T17:00`,
      "Home",
      "Her train is in at nine.",
    );
    put.run(
      RELEASES,
      "Month-end freeze",
      `${addDays(end, -2)}T09:00`,
      `${addDays(end, 2)}T17:00`,
      "",
      "Nothing goes out till it is over.",
    );

    const monday = addDays(first, -weekday(first));
    for (let week = 0; week * 7 <= diffDays(monday, last); week++)
      for (const [day, starts, ends, calendar, title, place, every = 1, from = 0] of WEEK) {
        const date = addDays(monday, week * 7 + day);
        if (week % every !== from || date < first || date > last) continue;
        if (calendar !== PERSONAL && HOLIDAYS.includes(date.slice(5))) continue;
        put.run(calendar, title, `${date}T${starts}`, `${date}T${ends}`, place, "");
      }
  })();
}
