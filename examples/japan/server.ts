// Japan's server is Bun's own `Bun.serve`: Bun bundles the page, and Bun carries the websocket. catboat gives it
// routes to spread among its own, and what the websocket does.
import { app, database, dev } from "catboat/app";
import { folder, type Store } from "catboat/files";
import { migrations } from "catboat/migrations";

import data from "./data.sql" with { type: "text" };
// An HTML file, imported, as `index.html` is below: Bun bundles the scripts and styles it names, and serves them. There
// is no build step.
import deckPage from "./deck.html";
import page from "./index.html";
import words from "./japan.md" with { type: "text" };
import migration from "./japan.migration.sql" with { type: "text" };

/**
 * Start Japan: a trip as decks of cards, and a page of one deck for a phone.
 *
 * @param file The SQLite file its rows are in (`JAPAN`), made if it isn't there. `:memory:` keeps nothing.
 * @param port Where it listens (`PORT`).
 * @param root The first member's sign-in link (`ROOT_TOKEN`): `foo` on your own machine.
 * @param secret What links are sealed with in the store (`LINK_KEY`). Unsaid, they are kept as they are.
 * @param kept Where a card's pictures are kept (`FILES`): a folder, or a bucket (`Bun.s3`).
 * @returns The store, Bun's server, and catboat's `s`, which reads and writes a doc as a member would.
 */
export function japan(
  file = process.env.JAPAN ?? `${import.meta.dir}/japan.sqlite`,
  port = Number(process.env.PORT ?? 3470),
  root?: string,
  secret?: string,
  kept: Store = folder(process.env.FILES ?? `${import.meta.dir}/files`),
) {
  const db = database(file);
  // The app is its migration: its tables, who sees what, and what a write means. It is run once on a store, which
  // remembers that it was; a change is another migration, after it.
  // With it come members and their links, files, and the door for agents.
  const { s } = app(db, { japan: migration }, { root, secret, files: kept, mcp: words });
  // Its first decks are a migration too, once there is a first member to make them.
  const migrate = migrations(db);
  migrate("japan seed", data);

  const server = Bun.serve({
    port,
    routes: {
      // `/`: index.html as Bun bundled it, with each `<catboat-doc>` in it filled for whoever asks. While you work
      // (`dev`) it is read again each time.
      ...s.page("/", page, { fresh: dev }),
      // `/deck?link=…`: one deck, for the pocket. Its link opens it, so nobody signs in.
      ...s.page("/deck", deckPage, { fresh: dev, guest: true }),
      // What every catboat app answers: signing in and out (`/in/…`, `/out`), files (`/file/…`), agents
      // (`/mcp/…`), and the way in for a page's websocket (`/live`).
      ...s.routes,
    },
    // Bun's own handler, `{ open, message, close }`: a page's write comes in as a message, and what it changed is
    // published to every page that has it open.
    websocket: s.websocket,
  });
  return { db, s, server };
}
