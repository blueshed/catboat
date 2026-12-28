// One example put beside another, on an app someone has changed: what is there stays as it is, its styles, its words for an
// agent and its page. And Lists' own dialog to share a list, on the page Blank is given of it.
import { expect, test } from "bun:test";

import { live, propose } from "../../examples/assemblies/door.ts";
import { write as lists } from "../../examples/assemblies/lists.ts";
import { part, type, until } from "../dom.ts";
import { opened, started } from "./started.ts";

const { s, at, door, tried, approved, grow } = started("beside");
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const told = async () => Object.keys(await live(door)).filter((name) => name.endsWith(".md"));

test("a stylesheet two of them share goes in with the first, and stays as it has been changed since", async () => {
  await approved(await grow("chat"));
  const shared = (await live(door))["columns.css"]!;
  expect(shared).toContain(".column");
  // whoever runs the app has it changed
  const changed = `${shared}\n.column { --in: 1rem; }\n`;
  await approved(await propose(door, { says: "More room in a column.", code: { "columns.css": changed } }));
  const poll = await tried(await grow("poll"));
  expect(Object.keys(poll.code)).not.toContain("columns.css");
  expect(poll.says).toBe("Polls at /poll: a question and its choices, with a vote each, changed at will.");
  await approved(JSON.stringify([poll]));
  expect((await live(door))["columns.css"]).toBe(changed);
  expect(await told()).toEqual(["chat.md", "poll.md"]);
});

test("Lists goes beside them, their words and the changed stylesheet left as they are; and it shares a list", async () => {
  await approved(await lists(door));
  expect(await told()).toEqual(["chat.md", "poll.md", "lists.md"]);
  expect((await live(door))["columns.css"]).toContain("--in: 1rem");
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  await opened(`${at}/`);
  await until(() => $("#new-list"), "Lists' page");
  type($<HTMLInputElement>("#new-list input"), "Shopping");
  await until(() => $("#lists > a-list"), "the list");
  location.hash = "#/list/1";
  await until(() => $("#list > the-list"), "the list, open");
  part($("#list > the-list"), "share").click();
  await until(() => $<HTMLDialogElement>("#sharing").open, "who to share it with");
  const others = [...document.querySelectorAll<HTMLButtonElement>("#others button")];
  expect([others.map((b) => b.textContent), $("#nobody").hidden]).toEqual([["Sam"], true]);
  others[0]!.click();
  await until(() => $("#list > a-share"), "shared");
  expect($("#list > a-share").getAttribute("data-name")).toBe("Sam");
});
