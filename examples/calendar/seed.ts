// Deterministic multi-year seed for the Calendar example (todo 306): 3 calendars for Root (Personal, Work, Releases)
// and 3,650+ events spanning 2025-01-01 to 2028-12-31, including tied timestamps and events on 2027-01-31 / 2027-02-01.
import type { Database } from "bun:sqlite";

const TITLES = [
  "Morning standup",
  "Design review",
  "Dentist checkup",
  "Sprint planning",
  "Family dinner",
  "Release cut",
  "Coffee with Alex",
  "Quarterly retro",
  "Gym session",
  "Customer call",
  "Docs polish",
  "Schema check",
];
const PLACES = ["", "Studio A", "Room 3", "Downtown Cafe", "Remote", "Harbour Park", "HQ"];
const HOURS = ["08:30", "09:00", "09:00", "10:00", "11:30", "13:00", "14:00", "16:30", "18:00"];
const END_HOURS = ["09:00", "09:30", "10:00", "11:00", "12:15", "14:00", "15:00", "17:15", "19:30"];

const pad = (n: number) => String(n).padStart(2, "0");

/** Seed 3 calendars and 3,650+ deterministic events across 2025–2028 inside one transaction. */
export function seedCalendar(db: Database) {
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
    // Named boundary events for live cross-month moves and tied timestamps for keyset paging.
    put.run(
      2,
      "January close review",
      "2027-01-31T10:00",
      "2027-01-31T11:00",
      "Room 3",
      "Move to Feb 1 to test live tabs.",
    );
    put.run(2, "Sync A (tied slot)", "2027-01-15T09:00", "2027-01-15T09:30", "Remote", "Keyset tie-breaker #1.");
    put.run(2, "Sync B (tied slot)", "2027-01-15T09:00", "2027-01-15T09:30", "Remote", "Keyset tie-breaker #2.");
    put.run(3, "v0.5 readiness check", "2027-02-01T10:00", "2027-02-01T11:00", "Remote", "First event of February.");
    // Multi-day spanning events (one inside mid-Jan week, one spanning Jan -> Feb boundary).
    put.run(1, "Winter offsite", "2027-01-13T09:00", "2027-01-15T17:00", "Bath", "Multi-day event across Wed–Fri.");
    put.run(3, "Month-end freeze", "2027-01-29T09:00", "2027-02-02T17:00", "Remote", "Spans January into February.");

    const start = Date.UTC(2025, 0, 1);
    const days = 365 * 4 + 1; // includes leap day 2028-02-29
    for (let d = 0; d < days; d++) {
      const dt = new Date(start + d * 86_400_000);
      const day = `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
      const count = d % 2 === 0 ? 3 : 2; // 3,653 generated + 6 named = 3,659 events
      for (let i = 0; i < count; i++) {
        const n = d * 7 + i * 13;
        const cal = (n % 3) + 1;
        const slot = (n + i) % HOURS.length;
        const title = `${TITLES[n % TITLES.length]} #${d + 1}-${i + 1}`;
        const place = PLACES[n % PLACES.length]!;
        put.run(cal, title, `${day}T${HOURS[slot]}`, `${day}T${END_HOURS[slot]}`, place, "");
      }
    }
  })();
}
