// The page at /search: what I ask, the notes found for it, and a note to add.
import { typed } from "catboat/thing";
const HTML = `<main class="search"><catboat-doc id="search" doc="search"></catboat-doc><input id="new-note" placeholder="A note for everyone" aria-label="A note for everyone" /></main>`;
catboat.define(
  "search-page",
  class extends HTMLElement {
    connectedCallback() {
      if (this.drawn) return;
      this.drawn = true;
      this.insertAdjacentHTML("beforebegin", HTML);
      typed(document.getElementById("new-note"), (text) =>
        document.getElementById("search").write("a-note", null, { text }),
      );
    }
  },
);
