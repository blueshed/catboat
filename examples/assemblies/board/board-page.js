// The page at /board: my score, then the top 50 in their places.
import { define } from "catboat/thing";
const HTML = `<main class="board column one"><h1>Leaderboard</h1><catboat-doc id="board" doc="board" class="rows"></catboat-doc></main>`;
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
