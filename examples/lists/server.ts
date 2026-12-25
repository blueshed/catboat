// Lists' server is Bun's own `Bun.serve`: Bun bundles the page, and Bun carries the websocket. catboat gives it
// routes to spread among its own, and what the websocket does.
import { app, database, dev } from "catboat/app";
import { folder, type Store } from "catboat/files";

// An HTML file, imported: Bun bundles the scripts and styles it names, and serves them. There is no build step.
import page from "./index.html";
// What agents are told, and the app's migration, each as its text.
import words from "./lists.md" with { type: "text" };
import migration from "./lists.migration.sql" with { type: "text" };

/**
 * Start Lists: shared lists, each seen by its maker and whoever they share it with.
 *
 * @param file The SQLite file its rows are in (`LISTS`), made if it isn't there. `:memory:` keeps nothing.
 * @param port Where it listens (`PORT`).
 * @param root The first member's sign-in link (`ROOT_TOKEN`): `foo` on your own machine.
 * @param secret What links are sealed with in the store (`LINK_KEY`). Unsaid, they are kept as they are.
 * @param files Where the files people put on an item are kept (`FILES`): a folder, or a bucket (`Bun.s3`).
 * @returns The store, Bun's server, and catboat's `s`, which reads and writes a doc as a member would.
 */
export function lists(
  file = process.env.LISTS ?? `${import.meta.dir}/lists.sqlite`,
  port = Number(process.env.PORT ?? 3430),
  root?: string,
  secret?: string,
  files: Store = folder(process.env.FILES ?? `${import.meta.dir}/files`),
) {
  const db = database(file);
  // The app is its migration: its tables, who sees what, and what a write means. It is run once on a store, which
  // remembers that it was; a change is another migration, after it.
  // With it come members and their links, undo, files, and the door for agents.
  const { s } = app(db, { lists: migration }, { root, secret, undo: true, files, mcp: words });

  const server = Bun.serve({
    port,
    routes: {
      // `/`: index.html as Bun bundled it, with each `<catboat-doc>` in it filled for whoever asks. While you work
      // (`dev`) it is read again each time.
      ...s.page("/", page, { fresh: dev }),
      // What every catboat app answers: signing in and out (`/in/…`, `/out`), files (`/file/…`), agents
      // (`/mcp/…`), and the way in for a page's websocket (`/live`).
      ...s.routes,
    },
    // Bun's own handler, `{ open, message, close }`: a page's write comes in as a message, and what it changed is
    // published to every page that has it open.
    websocket: s.websocket,
  });
  return { db, server, s };
}
