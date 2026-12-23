// The page at /bookings: the spaces in the column, and the open one beside it, its bookings in order and a form
// to book it.
import { route } from "catboat/route";
import { define, sent } from "catboat/thing";
const HTML = `<nav class="column"><h1>Spaces</h1><catboat-doc id="list" class="links"></catboat-doc><form id="add-space"><input id="new-space" name="name" placeholder="New space" aria-label="New space" required /></form></nav>
<main id="space" class="column"><a class="back">Spaces</a><catboat-doc id="here" class="rows"></catboat-doc>
<form id="book"><label>From<input id="starts" type="datetime-local" required /></label><label>To<input id="ends" type="datetime-local" required /></label><button>Book</button></form></main>`;
define(
  "bookings-page",
  class extends HTMLElement {
    connectedCallback() {
      this.setAttribute("data-catboat-page", "");
      if (this.firstChild) return;
      this.innerHTML = HTML;
      const $ = (id) => document.getElementById(id);
      route({
        places: { here: $("here"), list: $("list") },
        home: "spaces",
        beside: { space: { list: "spaces", row: "a-space" } },
      });
      $("add-space").addEventListener("submit", (e) => {
        e.preventDefault();
        const name = $("new-space").value.trim();
        if (name) void sent($("list").add("a-space", { name }), $("new-space"));
      });
      $("book").addEventListener("submit", (e) => {
        e.preventDefault();
        void sent(
          $("here").add("a-booking", { starts: $("starts").value, ends: $("ends").value }),
          $("starts"),
          $("ends"),
        );
      });
    }
  },
);
