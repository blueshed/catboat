// What every page test is held to, by the page it runs in (`tests/dom.ts`).
import { expect, test } from "bun:test";

import { enter, leave } from "../dom.ts";

test("a page asks in a dialog of its own, never the browser's", async () => {
  // confirm, alert and prompt aren't shown everywhere (a WebView, a browser pane): there they answer nothing,
  // unseen. Every page test is held to it: a page that asks by one is refused as it's left (tests/dom.ts).
  enter("http://localhost/");
  expect([confirm("Drop it?"), alert("Dropped"), prompt("Its name?")]).toEqual([undefined, undefined, undefined]);
  await expect(leave()).rejects.toThrow("the page asked by confirm, alert, prompt: it asks in a <dialog> of its own");
  enter("http://localhost/");
  await leave();
});

test("an element that gives itself children or attributes as it is made is refused in a page test, as by a browser", async () => {
  // a browser reports it, and the page has one that does nothing; every page test is held to
  // it (tests/dom.ts)
  enter("http://localhost/");
  customElements.define(
    "full-made",
    class extends HTMLElement {
      constructor() {
        super();
        this.append("words");
      }
    },
  );
  customElements.define(
    "shadow-made",
    class extends HTMLElement {
      constructor() {
        super();
        this.attachShadow({ mode: "open" }).append("words");
      }
    },
  );
  expect(() => document.createElement("full-made")).toThrow("<full-made> has children or attributes as it is made");
  // its own shadow is its to fill
  expect(document.createElement("shadow-made").shadowRoot!.textContent).toBe("words");
  await leave();
});
