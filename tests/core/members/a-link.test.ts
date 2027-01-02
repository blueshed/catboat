// `catboat/a-link`, in happy-dom, with no server: the row a link made for an agent is drawn as, and what it
// asks of its doc.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";

import { drawn, enter, leave, part, until } from "../../dom.ts";

const asked: unknown[] = [];
const told: string[] = [];
let link: HTMLElement;

beforeAll(async () => {
  enter("http://localhost/");
  await import("catboat/a-link");
  document.body.innerHTML = `<a-link key="3" data-name="claude" data-path="/mcp/abc" data-colour="1"></a-link>`;
  link = document.querySelector("a-link")!;
  addEventListener("write", (e) => asked.push((e as CustomEvent).detail));
  addEventListener("said", (e) => told.push((e as CustomEvent).detail));
});
afterAll(leave);

test("a link made for an agent: its name and its button copy it, its day ends it, ↻ replaces it, × asks first", async () => {
  await drawn();
  const until_ = part<HTMLInputElement>(link, "until");
  expect([part(link, "words").textContent, part(link, "kind").getAttribute("aria-label"), until_.value]).toEqual([
    "claude",
    "Agent",
    "",
  ]);
  const clipboard = spyOn(navigator.clipboard, "writeText").mockImplementation(async () => {});
  part(link, "words").click();
  await until(() => told.length, "the notice");
  expect([told, clipboard.mock.calls]).toEqual([["claude’s link is copied"], [["http://localhost/mcp/abc"]]]);
  expect(part(link, "copy").getAttribute("aria-label")).toBe("Copy this link");
  part(link, "copy").click();
  await until(() => told.length === 2, "the second notice");
  expect(clipboard.mock.calls).toEqual([["http://localhost/mcp/abc"], ["http://localhost/mcp/abc"]]);
  clipboard.mockRestore();

  // the last day it opens: it ends as that day does, by the world's clock; cleared, it doesn't end
  until_.value = "2027-01-31";
  until_.dispatchEvent(new Event("change"));
  link.setAttribute("data-until", "2027-01-31T23:59:59Z");
  await drawn();
  expect(until_.value).toBe("2027-01-31");
  until_.value = "";
  until_.dispatchEvent(new Event("change"));
  part(link, "replace").click();
  expect(asked).toEqual([{ until: "2027-01-31T23:59:59Z" }, { until: null }, { replace: 1 }]);

  part(link, "drop").click();
  expect(part(link, "asks").textContent).toBe("Delete the link “claude”? An agent using it is shut out.");
  part(link, "sure").click();
  expect(asked.at(-1)).toBeNull();
});
