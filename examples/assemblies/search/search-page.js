// The page at /search: what I ask, the notes found for it, and a note to add.
import { define, sent } from "catboat/thing";
const HTML = `<main class="search column one"><h1>Notes</h1><catboat-doc id="search" doc="search" class="rows"></catboat-doc><form id="add-note"><input id="new-note" name="text" placeholder="A note for everyone" aria-label="A note for everyone" required /></form></main>`;
define(
  "search-page",
  class extends HTMLElement {
    connectedCallback() {
      this.setAttribute("data-catboat-page", "");
      if (this.firstChild) return;
      this.innerHTML = HTML;
      document.getElementById("add-note").addEventListener("submit", (e) => {
        e.preventDefault();
        const input = document.getElementById("new-note");
        const text = input.value.trim();
        if (text) void sent(document.getElementById("search").add("a-note", { text }), input);
      });
    }
  },
);
