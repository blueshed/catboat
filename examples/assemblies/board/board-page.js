// The page at /board: my score, then the top 50 in their places.
import { define } from "catboat/thing";
const HTML = `<main class="board"><catboat-doc id="board" doc="board"></catboat-doc></main>`;
define(
  "board-page",
  class extends HTMLElement {
    connectedCallback() {
      this.setAttribute("data-catboat-page", "");
      if (this.firstChild) return;
      this.innerHTML = HTML;
    }
  },
);
