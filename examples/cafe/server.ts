// The café's server is Bun's own `Bun.serve`: Bun bundles the page, and Bun carries the websocket. catboat gives it
// routes to spread among its own, and what the websocket does.
import { app, database, dev } from "catboat/app";
import { folder, type Store } from "catboat/files";

// What agents are told, and the app's migration, each as its text.
import words from "./cafe.md" with { type: "text" };
import migration from "./cafe.migration.sql" with { type: "text" };
// An HTML file, imported: Bun bundles the scripts and styles it names, and serves them. There is no build step.
import page from "./index.html";
import orderPage from "./order.html";

/**
 * Start the café: front of house, the kitchen, and a customer who follows their own order.
 *
 * @param file The SQLite file its rows are in (`CAFE`), made if it isn't there. `:memory:` keeps nothing.
 * @param port Where it listens (`PORT`).
 * @param root The first member's sign-in link (`ROOT_TOKEN`): `foo` on your own machine.
 * @param secret What links are sealed with in the store (`LINK_KEY`). Unsaid, they are kept as they are.
 * @param kept Where its brochures are kept (`FILES`): a folder, or a bucket (`Bun.s3`).
 * @returns The store, and Bun's server.
 */
export function cafe(
  file = process.env.CAFE ?? `${import.meta.dir}/cafe.sqlite`,
  port = Number(process.env.PORT ?? 3450),
  root?: string,
  secret?: string,
  kept: Store = folder(process.env.FILES ?? `${import.meta.dir}/files`),
) {
  const db = database(file);
  // The app is its migration: its tables, who sees what, and what a write means. It is run once on a store, which
  // remembers that it was; a change is another migration, after it.
  // With it come members and their links, files, and the door for agents. The first member is front of house.
  const { s } = app(db, { cafe: migration }, { root, secret, owner: { front: 1 }, files: kept, mcp: words });

  const server = Bun.serve({
    port,
    routes: {
      // `/`: index.html as Bun bundled it, with each `<catboat-doc>` in it filled for whoever asks. While you work
      // (`dev`) it is read again each time.
      ...s.page("/", page, { fresh: dev }),
      // `/order?link=…`: a customer's page. Their link says who they are, so they need no account.
      ...s.page("/order", orderPage, { fresh: dev, guest: true }),
      // What every catboat app answers: signing in and out (`/in/…`, `/out`), files (`/file/…`), agents
      // (`/mcp/…`), and the way in for a page's websocket (`/live`).
      ...s.routes,
    },
    // Bun's own handler, `{ open, message, close }`: a page's write comes in as a message, and what it changed is
    // published to every page that has it open.
    websocket: s.websocket,
  });
  return { db, server };
}
