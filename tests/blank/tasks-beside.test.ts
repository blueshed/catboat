// Tasks, in a Blank that has a page at a path of its own (polls, at `/poll`): it goes beside lists, at `/`, and that page
// is let be.
import { expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import { write as lists } from "../../examples/assemblies/lists.ts";
import { write as pattern } from "../../examples/assemblies/patterns.ts";
import { write as tasks } from "../../examples/assemblies/tasks.ts";
import { blank } from "../../examples/blank/server.ts";
import { browser, enter, leave, loaded, until } from "../dom.ts";

test("tasks go beside lists, and leave a page at a path of its own as it was", async () => {
  const dir = mkdtempSync(tmpdir() + "/tasks-beside-");
  const { db, server, s, writer } = blank(dir + "/test.sqlite", {
    port: 0,
    root: "foo",
    store: folder(dir + "/files"),
  });
  const url = `http://localhost:${server.port}`;
  const door = url + writer;
  const page = import.meta.dir + "/../../examples/blank/page.ts";
  const headings = () => [...document.querySelectorAll("nav h1")].map((h) => h.textContent);
  browser.link = "foo";
  enter(url + "/");
  try {
    for (const write of [() => lists(door), () => pattern(door, "poll"), () => tasks(door)]) {
      const { key } = (JSON.parse(await write()) as { key: number }[])[0]!;
      const draft = () => s.read(1, "assemblies").find((t) => t.key === key)!.fields as Record<string, unknown>;
      await until(() => draft().tested, "it is tried");
      const { draft: n, version } = draft();
      s.write(1, { doc: "assemblies", kind: "an-assembly", key, fields: { approve: { draft: n, version } } });
    }
    const failed = spyOn(console, "error").mockImplementation(() => {});
    try {
      await loaded(url + "/poll", page);
      await until(() => customElements.get("poll-page") && customElements.get("a-task"), "each script has run");
      await Bun.sleep(50);
      expect([headings(), document.getElementById("new-task"), document.getElementById("no")?.textContent]).toEqual([
        ["Polls"],
        null,
        "",
      ]);
      expect(failed).not.toHaveBeenCalled();
    } finally {
      failed.mockRestore();
    }
    await loaded(url + "/", page);
    await until(() => document.getElementById("new-task"), "tasks beside lists");
    expect(headings()).toEqual(["Lists", "Tasks"]);
  } finally {
    await leave();
    await server.stop(true);
    db.close();
    rmSync(dir, { force: true, recursive: true });
  }
});
