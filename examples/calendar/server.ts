// Calendar's server is Bun's own `Bun.serve`: Bun bundles the page, and Bun carries the websocket. catboat gives it
// routes to spread among its own, and what the websocket does.
import { app, database, dev } from "catboat/app";
import { migrations } from "catboat/migrations";

import words from "./calendar.md" with { type: "text" };
import migration from "./calendar.migration.sql" with { type: "text" };
// An HTML file, imported: Bun bundles the scripts and styles it names, and serves them. There is no build step.
import page from "./index.html";
import { seedCalendar } from "./seed.ts";

/**
 * Start Calendar: calendars of one's own and shared, a week or a month at a time.
 *
 * @param file The SQLite file its rows are in (`CALENDAR`), made if it isn't there. `:memory:` keeps nothing.
 * @param port Where it listens (`PORT`).
 * @param root The first member's sign-in link (`ROOT_TOKEN`): `foo` on your own machine.
 * @param secret What links are sealed with in the store (`LINK_KEY`). Unsaid, they are kept as they are.
 * @returns The store, Bun's server, and catboat's `s`, which reads and writes a doc as a member would.
 */
export function calendar(
  file = process.env.CALENDAR ?? `${import.meta.dir}/calendar.sqlite`,
  port = Number(process.env.PORT ?? 3480),
  root?: string,
  secret?: string,
) {
  const db = database(file);
  // The app is its migration: its tables, who sees what, and what a write means. It is run once on a store, which
  // remembers that it was; a change is another migration, after it.
  // With it come members and their links, and the door for agents.
  const { s } = app(db, { calendar: migration }, { root, secret, mcp: words });
  // Its first calendars are a migration too, once there is a first member to own them.
  const migrate = migrations(db);
  migrate("calendar seed", () => seedCalendar(db));

  const server = Bun.serve({
    port,
    routes: {
      // `/`: index.html as Bun bundled it, with each `<catboat-doc>` in it filled for whoever asks. While you work
      // (`dev`) it is read again each time.
      ...s.page("/", page, { fresh: dev }),
      // What every catboat app answers: signing in and out (`/in/…`, `/out`), agents (`/mcp/…`), and the way in
      // for a page's websocket (`/live`).
      ...s.routes,
    },
    // Bun's own handler, `{ open, message, close }`: a page's write comes in as a message, and what it changed is
    // published to every page that has it open.
    websocket: s.websocket,
  });
  return { db, s, server };
}
