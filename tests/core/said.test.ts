// The page's words (`lightsail/said`): a refusal on its one line until something is written; a notice at its top,
// heard as it is said, and gone once its animation ends.
import { afterAll, beforeAll, expect, test } from "bun:test";

import { enter, leave } from "../dom.ts";

beforeAll(() => {
  enter("http://localhost/");
  document.body.innerHTML = `<p id="no" role="status"></p>`;
});
afterAll(leave);

test("a refusal stays on the line until a write; a notice is said at the top, one at a time, until it has been seen", async () => {
  const { notice, say } = await import("lightsail/said");
  // where a notice is said is there before anything is, so what it says is heard
  const at = document.getElementById("said")!;
  expect([at.getAttribute("role"), at.textContent]).toEqual(["status", ""]);

  dispatchEvent(new CustomEvent("no", { detail: "somebody has that name" }));
  dispatchEvent(new CustomEvent("said", { detail: "Sam’s link is copied" }));
  expect(document.getElementById("no")!.textContent).toBe("somebody has that name");
  expect(at.textContent).toBe("Sam’s link is copied");
  // a new one takes its place, and goes when its animation ends; the refusal is there until something is written
  notice("Items go in aisles");
  expect(at.innerHTML).toBe("<p>Items go in aisles</p>");
  at.firstElementChild!.dispatchEvent(new Event("animationend"));
  expect(at.innerHTML).toBe("");
  expect(document.getElementById("no")!.textContent).toBe("somebody has that name");
  dispatchEvent(new Event("wrote"));
  expect(document.getElementById("no")!.textContent).toBe("");

  // taken away by the page, where a notice is said is made again; a page with no line says no refusal
  at.remove();
  document.getElementById("no")!.remove();
  say("nowhere to say it");
  notice("Orders ring in");
  expect(document.getElementById("said")!.textContent).toBe("Orders ring in");
});
