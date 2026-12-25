// Northwind's server is Bun's own `Bun.serve`: Bun bundles the page, and Bun carries the websocket. catboat gives it
// routes to spread among its own, and what the websocket does.
import { app, database, dev } from "catboat/app";
import { migrations } from "catboat/migrations";

// An HTML file, imported, as `index.html` is below: Bun bundles the scripts and styles it names, and serves them. There
// is no build step.
import customerPage from "./customer.html";
import data from "./data.sql" with { type: "text" };
import dates from "./dates.sql" with { type: "text" };
import page from "./index.html";
import words from "./northwind.md" with { type: "text" };
import migration from "./northwind.migration.sql" with { type: "text" };

/**
 * Start Northwind: a company's orders, each seen by whoever took it and those above them.
 *
 * @param file The SQLite file its rows are in (`NORTHWIND`), made if it isn't there. `:memory:` keeps nothing.
 * @param port Where it listens (`PORT`).
 * @param root The first member's sign-in link (`ROOT_TOKEN`): `foo` on your own machine.
 * @param secret What links are sealed with in the store (`LINK_KEY`). Unsaid, they are kept as they are.
 * @returns The store, Bun's server, and catboat's `s`, which reads and writes a doc as a member would.
 */
export function northwind(
  file = process.env.NORTHWIND ?? `${import.meta.dir}/northwind.sqlite`,
  port = Number(process.env.PORT ?? 3460),
  root?: string,
  secret?: string,
) {
  const db = database(file);
  // The app is its migration: its tables, who sees what, and what a write means. It is run once on a store, which
  // remembers that it was; a change is another migration, after it.
  // With it come members and their links, and the door for agents.
  const { s } = app(db, { northwind: migration }, { root, secret, mcp: words });
  // Its first rows are migrations too, once there is a first member: whoever is at the top of the tree.
  const migrate = migrations(db);
  migrate("northwind seed", () => {
    db.run(data);
    db.run(`update member set name = (select first || ' ' || last from employee where reports_to is null)
      where id = 1 and name = 'Root'`);
  });
  migrate("northwind dates", () => db.run(dates));

  const server = Bun.serve({
    port,
    routes: {
      // `/`: index.html as Bun bundled it, with each `<catboat-doc>` in it filled for whoever asks. While you work
      // (`dev`) it is read again each time.
      ...s.page("/", page, { fresh: dev }),
      // `/customer?link=…`: a customer's page. Their link says who they are, so they need no account.
      ...s.page("/customer", customerPage, { fresh: dev, guest: true }),
      // What every catboat app answers: signing in and out (`/in/…`, `/out`), agents (`/mcp/…`), and the way in
      // for a page's websocket (`/live`).
      ...s.routes,
    },
    // Bun's own handler, `{ open, message, close }`: a page's write comes in as a message, and what it changed is
    // published to every page that has it open.
    websocket: s.websocket,
  });
  return { db, server, s };
}
