// An app grown by an assembly read whole: a day for each job (`examples/assemblies/due/`), written into the Jobs app that
// `src/assemblies/assemblies.md` shows every agent at Blank's door. It is tried in private, approved, used from the page and through
// the door, undone, and there after a restart.
import { beforeAll, expect, spyOn, test } from "bun:test";

import type { CatboatDoc } from "catboat/doc";
import { folder } from "catboat/files";

import { call, propose } from "../../examples/assemblies/door.ts";
import { blank } from "../../examples/blank/server.ts";
import { shown } from "../core/assemblies/assemblies-harness.ts";
import { approve, part, sockets, spread, type, until } from "../dom.ts";
import { opened, reopened, started } from "./started.ts";

const { dir, file, db, server, s, at, door, tried, grow } = started("due");
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
/** What an agent asks of the door, and what it's told. */
const agent = async (name: string, args: object) => (await call(door, name, args)).content[0]!.text;
const row = () => $("a-job");
const day = () => part<HTMLInputElement>(row(), "due");
/** A day set as a person sets one: written in, and its form sent. */
const set = (to: string) => {
  day().value = to;
  part<HTMLFormElement>(row(), "day").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
};
const JOB = { doc: "jobs", kind: "a-job", key: 1 };

beforeAll(async () => {
  await opened(`${at}/`);
  await until(() => sockets.at(-1)?.readyState === WebSocket.OPEN, "socket");
  const jobs = shown(await Bun.file(`${import.meta.dir}/../../src/assemblies/assemblies.md`).text());
  await tried(await propose(door, { says: "Jobs for the house.", code: jobs }));
  await approve();
  await until(() => $("home-page form"), "Jobs");
  type($<HTMLInputElement>(`home-page input[name="words"]`), "Sweep the yard");
  await until(row, "a job");
});

test("a day is tried in private: what is written in the trial is nobody's, and gone with it", async () => {
  const told = await grow("due");
  expect(await tried(told)).toMatchObject({
    says: "Each job may have a day it is due.",
    tested: expect.stringContaining("It runs on a copy of the store, and a start after it. No table has fewer rows."),
  });
  const [{ key }] = JSON.parse(told) as [{ key: number }];
  const seen: Record<string, any>[] = [];
  const hear = (e: Event) => seen.push(...spread((e as CustomEvent).detail));
  const say = (m: object) => $<CatboatDoc>("#assemblies").say({ try: key, ...m });
  addEventListener("try", hear);
  await say({ open: "jobs" });
  await say({ ...JOB, fields: { due: "2028-02-29" }, mark: 9 });
  await until(() => seen.some((m) => m.done === 9), "the day, in the trial");
  await until(() => seen.some((m) => m.fields?.due === "2028-02-29"), "the day, told in the trial");
  await say({ shut: 1 });
  seen.length = 0;
  await say({ open: "jobs" });
  await until(() => seen.some((m) => m.doc === "jobs" && m.opened), "a second trial");
  expect(JSON.stringify(seen)).not.toContain("2028-02-29");
  await say({ shut: 1 });
  removeEventListener("try", hear);
  expect(db.query("select * from job").get()).not.toHaveProperty("due");
});

test("approved, a day is set on the page and through the door, refused where there is no such day, and taken off", async () => {
  const reload = spyOn(location, "reload").mockImplementation(() => {});
  await approve();
  await until(() => reload.mock.calls.length, "the page, to be loaded again");
  reload.mockRestore();
  await reopened(`${at}/`);
  await until(() => row() && day(), "the job, with a day to set");
  expect(day().value).toBe("");
  // typed, a date changes at each digit of its year: nothing is written until it is set
  for (const typed of ["0002-02-28", "0020-02-28", "0202-02-28", "2028-02-28"]) {
    day().value = typed;
    day().dispatchEvent(new Event("change", { bubbles: true }));
  }
  expect(db.query("select due from job").get()).toEqual({ due: null });
  set("2028-02-29");
  await until(() => row().getAttribute("data-due") === "2028-02-29", "the day, set");
  // ticked, it keeps its day
  part(row(), "done").click();
  await until(() => row().getAttribute("data-done") === "1", "ticked");
  expect(row().getAttribute("data-due")).toBe("2028-02-29");
  expect(await agent("edit_thing", { ...JOB, fields: { due: "2027-02-29" } })).toBe(
    "a job is due on a day, as 2027-01-04",
  );
  expect(await agent("read_instructions", {})).toContain("Each job may have a day it is due.");
  expect(await agent("read_instructions", {})).toContain("`jobs` is the house's jobs");
  await agent("edit_thing", { ...JOB, fields: { due: "2028-03-01" } });
  await until(() => day().value === "2028-03-01", "the day, moved by an agent");
  set("");
  await until(() => !row().hasAttribute("data-due"), "no day");
  await s.write(1, { doc: "jobs", kind: "a-job", fields: { words: "Paint the gate", due: "2028-04-01" } });
  await until(() => document.querySelectorAll("a-job").length === 2, "a job added with its day");
  expect(part<HTMLInputElement>($(`a-job[key="2"]`), "due").value).toBe("2028-04-01");
});

test("started again, the store has each day", async () => {
  await server.stop(true);
  db.close();
  const later = blank(file, { port: 0, root: "foo", store: folder(dir) });
  try {
    expect((await later.s.read(1, "jobs")).map((t) => t.fields!.due)).toEqual([null, "2028-04-01"]);
  } finally {
    await later.server.stop(true);
    later.db.close();
  }
});
