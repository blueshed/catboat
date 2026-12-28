// A page of the tests' own (`tests/dom.ts`) is left as its server runs on, in the same process.
import { expect, test } from "bun:test";

import { enter, leave, until } from "../../../dom.ts";

test("what a server sets for its next turn as a page is left is still done", async () => {
  enter("http://localhost/");
  let did = false;
  customElements.define(
    "the-last",
    class extends HTMLElement {
      disconnectedCallback() {
        setTimeout(() => (did = true));
      }
    },
  );
  document.body.append(document.createElement("the-last"));
  await leave();
  await until(() => did, "its next turn", 1000);
  expect(did).toBe(true);
});
