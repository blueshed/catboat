// What the tests of the blank page share: a blank app for a file's tests, and its page as the first member opens it.
import { afterAll } from "bun:test";
import { tmpdir } from "node:os";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { folder } from "catboat/files";

import { write } from "../../examples/assemblies/carry.ts";
import { blank, type BlankOptions } from "../../examples/blank/server.ts";
import { columns } from "../../src/sql.ts";
import { browser, enter, leave, loaded, until } from "../dom.ts";

/** The patterns: each a page at a path of its own, and any of them beside the rest. */
export const PATTERNS = ["chat", "inbox", "poll", "board", "bookings", "reminders", "search", "dungeon"];

/** What an `instructions.sql` tells an agent: each of its words, by the name it is told as. */
export function words(sql: string) {
  const text = (column: number) =>
    [...columns(sql, column)].map((said) => said.findLast(({ kind }) => kind === "string")!.value);
  const told = text(4);
  return text(3).map((name, i) => [name, told[i]]);
}

/** A blank app, where it is (`at`) and its agent's `door`: its store (`file`) and its files (`dir`) are in the temporary
 * folder, which `tests/tmpdir.ts` takes away, and it is stopped once the file's tests are done. */
export function started(name: string, options: Partial<BlankOptions> = {}) {
  const dir = `${tmpdir()}/blank-${name}`;
  const file = `${dir}.sqlite`;
  const app = blank(file, { port: 0, root: "foo", store: folder(dir), ...options });
  const at = `http://localhost:${app.server.port}`;
  /** An assembly written through the door is answered before it is tried: what it says a moment after, once it is. */
  const tried = (told: string) => {
    const [{ key }] = JSON.parse(told) as [{ key: number }];
    return until(() => {
      const fields = app.s.read(1, "assemblies").find((t) => t.key === key)!.fields as Record<string, any>;
      return fields.tested != null && { key, ...fields };
    }, "the assembly, tried") as Promise<Record<string, any>>;
  };
  /** Once it is tried, approved by the first member, as at their page. */
  const approved = async (told: string) => {
    const { key, draft, version } = await tried(told);
    app.s.write(1, { doc: "assemblies", kind: "an-assembly", key, fields: { approve: { draft, version } } });
  };
  const door = at + app.writer;
  /** A folder of `examples/assemblies/`, written in through the door as `blank:in` does: what the door said. */
  const grow = (name: string) => write(door, `${import.meta.dir}/../../examples/assemblies/${name}`);
  afterAll(async () => {
    if (GlobalRegistrator.isRegistered) await leave();
    await app.server.stop(true);
    app.db.close();
  });
  return { ...app, dir, file, at, door, tried, approved, grow };
}

/** The page at an address, as the first member opens it: its body as the server gives it, and its script run. */
export async function opened(url: string) {
  browser.link = "foo";
  enter(url);
  const html = await (await fetch(url, { headers: { cookie: "link=foo" } })).text();
  document.body.innerHTML = html.slice(html.indexOf(">", html.indexOf("<body")) + 1, html.indexOf("</body>"));
  await import("../../examples/blank/page.ts");
}

/** The page loaded again at an address, as a browser does it: a window of its own, and the page's script run anew. */
export const reopened = (url: string) => loaded(url, `${import.meta.dir}/../../examples/blank/page.ts`);
