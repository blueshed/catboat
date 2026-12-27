// Tasks, in a Blank that has a page at a path of its own (polls, at `/poll`): it goes beside Lists, at `/`, and that page
// is let be. An app has one page at `/`: Tasks is tried and refused where that isn't Lists', and neither Lists nor
// another app's page takes the place of one that others are built on.
import { expect, spyOn, test } from "bun:test";

import { write as lists } from "../../examples/assemblies/lists.ts";
import { until } from "../dom.ts";
import { opened, reopened, started } from "./started.ts";

const { s, at, door, tried, approved, grow } = started("tasks-beside");
const desktop = started("tasks-desktop");
const NO_PLACE = `No matching export in "home-page.js" for import "listsPage"`;
const headings = () => [...document.querySelectorAll("nav h1")].map((h) => h.textContent);

/** Opened where tasks has no place, the page has none of it, and nothing is said to be wrong. */
async function letBe(open: () => Promise<void>, there: () => unknown, what: string) {
  const failed = spyOn(console, "error").mockImplementation(() => {});
  try {
    await open();
    await until(() => there() && customElements.get("a-task"), what);
    await Bun.sleep(50);
    expect([document.getElementById("new-task"), document.getElementById("no")?.textContent]).toEqual([null, ""]);
    expect(failed).not.toHaveBeenCalled();
  } finally {
    failed.mockRestore();
  }
}

test("tasks go beside lists, and leave a page at a path of its own as it was", async () => {
  await approved(await lists(door));
  await approved(await grow("poll"));
  await approved(await grow("tasks"));
  await letBe(
    () => opened(`${at}/poll`),
    () => customElements.get("poll-page"),
    "each script has run",
  );
  expect(headings()).toEqual(["Polls"]);
  await reopened(`${at}/`);
  await until(() => document.getElementById("new-task"), "tasks beside lists");
  expect(headings()).toEqual(["Lists", "Tasks"]);
  // a step stands below all it waits on, in whatever order the steps were made
  await s.write(1, { doc: "tasks", kind: "a-task", fields: { name: "Supper" } });
  const [SERVE, BREAD, SOUP, PREP] = [1, 2, 3, 4];
  for (const name of ["Serve", "Bread", "Soup", "Prep"])
    await s.write(1, { doc: "task/1", kind: "a-step", fields: { name } });
  for (const [key, join] of [
    [SERVE, BREAD],
    [SERVE, SOUP],
    [BREAD, PREP],
    [SOUP, PREP],
  ])
    await s.write(1, { doc: "task/1", kind: "a-step", key: key!, fields: { join } });
  location.hash = "#task/1";
  const rows = () =>
    Object.fromEntries(
      [...document.querySelectorAll<HTMLElement>("#the-task > a-step")].map((b) => [b.dataset.name, b.style.gridRow]),
    );
  await until(() => rows().Serve === "4", "the wall, laid");
  expect(rows()).toEqual({ Prep: "2", Bread: "3", Soup: "3", Serve: "4" });
  // the desktop's page in place of Lists' would leave Tasks nowhere to stand: its trial says so
  expect(await tried(await grow("desktop"))).toMatchObject({ fails: 1, tested: expect.stringContaining(NO_PLACE) });
});

test("on another app's page, Tasks fails its trial, and Lists is refused", async () => {
  await desktop.approved(await desktop.grow("desktop"));
  await expect(lists(desktop.door)).rejects.toThrow("there is a page at / already, and Lists would replace it");
  expect(await desktop.tried(await desktop.grow("tasks"))).toMatchObject({
    fails: 1,
    tested: expect.stringContaining(NO_PLACE),
  });
});
