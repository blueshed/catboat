// The page at /bookings: the spaces in the column, and the open one beside it, its bookings in order and a form
// to book it.
import { route } from "catboat/route";
import { sent, typed } from "catboat/thing";
const HTML = `<nav><h2>Spaces</h2><catboat-doc id="list"></catboat-doc><input id="new-space" placeholder="New space" aria-label="New space" /></nav>
<main id="space" hidden><a class="back">Spaces</a><catboat-doc id="here"></catboat-doc>
<form id="book"><label>From <input id="starts" type="datetime-local" required /></label><label>to <input id="ends" type="datetime-local" required /></label><button>Book</button></form></main>`;
catboat.define(
  "bookings-page",
  class extends HTMLElement {
    connectedCallback() {
      if (this.drawn) return;
      this.drawn = true;
      this.insertAdjacentHTML("beforebegin", HTML);
      const $ = (id) => document.getElementById(id);
      route({ here: $("here"), list: $("list") }, "spaces", { space: { list: "spaces", row: "a-space" } }, (doc) => {
        $("space").hidden = !doc.startsWith("space/");
      });
      typed($("new-space"), (name) => $("list").write("a-space", null, { name }));
      $("book").addEventListener("submit", (e) => {
        e.preventDefault();
        void sent(
          $("here").write("a-booking", null, { starts: $("starts").value, ends: $("ends").value }),
          $("starts"),
          $("ends"),
        );
      });
    }
  },
);
