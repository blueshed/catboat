// Tasks, in a Blank that has a page at a path of its own (polls, at `/poll`): it goes beside lists, at `/`, and that page
// is let be, and so is another page put at `/` in place of lists' (the desktop).
import { expect, spyOn, test } from "bun:test";

import { write as carried } from "../../examples/assemblies/carry.ts";
import { write as lists } from "../../examples/assemblies/lists.ts";
import { write as pattern } from "../../examples/assemblies/patterns.ts";
import { write as tasks } from "../../examples/assemblies/tasks.ts";
import { until } from "../dom.ts";
import { opened, reopened, started } from "./started.ts";

const { at, door, approved } = started("tasks-beside");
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
  await approved(await pattern(door, "poll"));
  await approved(await tasks(door));
  await letBe(
    () => opened(`${at}/poll`),
    () => customElements.get("poll-page"),
    "each script has run",
  );
  expect(headings()).toEqual(["Polls"]);
  await reopened(`${at}/`);
  await until(() => document.getElementById("new-task"), "tasks beside lists");
  expect(headings()).toEqual(["Lists", "Tasks"]);
  await approved(await carried(door, `${import.meta.dir}/../../examples/assemblies/desktop`));
  await letBe(
    () => reopened(`${at}/`),
    () => document.querySelector("home-page textarea"),
    "the desktop",
  );
});
