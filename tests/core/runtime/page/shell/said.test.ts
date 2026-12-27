// The page's words (`catboat/said`): a refusal on its one line until something is written; a notice at its top,
// heard as it is said, and gone once its animation ends.
import { afterAll, beforeAll, expect, jest, test } from "bun:test";

import { enter, leave } from "../../../../dom.ts";

beforeAll(() => {
  enter("http://localhost/");
});
afterAll(leave);

test("a refusal stays on the line until a write; a notice is said at the top, one at a time, until it has been seen", async () => {
  const { notice, say } = await import("catboat/said");
  // where each is said is there before anything is, so what it says is heard, and "Not connected" has its line
  const at = document.getElementById("said")!;
  for (const line of [document.getElementById("no")!, at])
    expect([line.getAttribute("role"), line.textContent]).toEqual(["status", ""]);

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

  // taken away by the page, both `#said` and `#no` are made again when words are said
  at.remove();
  document.getElementById("no")!.remove();
  say("");
  expect(document.getElementById("no")).toBeNull();
  say("nowhere to say it");
  notice("Orders ring in");
  expect([document.getElementById("no")!.getAttribute("role"), document.getElementById("no")!.textContent]).toEqual([
    "status",
    "nowhere to say it",
  ]);
  expect(document.getElementById("said")!.textContent).toBe("Orders ring in");
});

test("an empty notice says nothing; one with no animation to end is gone as long after", async () => {
  const { notice } = await import("catboat/said");
  const at = document.getElementById("said")!;
  jest.useFakeTimers();
  try {
    notice("Items go in aisles");
    notice("");
    expect(at.innerHTML).toBe("<p>Items go in aisles</p>");
    // this page has no catboat/page.css, so no animation: it is taken away after the animation's six seconds
    notice("Orders ring in");
    jest.advanceTimersByTime(5999);
    expect(at.innerHTML).toBe("<p>Orders ring in</p>");
    jest.advanceTimersByTime(1);
    expect(at.innerHTML).toBe("");
  } finally {
    jest.useRealTimers();
  }
});

test("while a dialog is open a refusal is said on its own line, until something is written or it closes", async () => {
  const { say } = await import("catboat/said");
  document.body.insertAdjacentHTML("beforeend", `<dialog><p role="alert"></p></dialog>`);
  const dialog = document.querySelector("dialog")!;
  const [own, page] = [dialog.firstElementChild!, document.getElementById("no")!];
  say("");
  say("said on the page");
  expect([own.textContent, page.textContent]).toEqual(["", "said on the page"]);
  dialog.showModal();
  dispatchEvent(new CustomEvent("no", { detail: "a deck needs a name" }));
  expect(own.textContent).toBe("a deck needs a name");
  dispatchEvent(new Event("wrote"));
  expect([own.textContent, page.textContent]).toEqual(["", ""]);
  say("a deck needs a name");
  dialog.close();
  expect(own.textContent).toBe("");
});
