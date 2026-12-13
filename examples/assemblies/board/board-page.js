// The page at /board: my score, then the top 50 in their places.
const HTML = `<main class="board"><catboat-doc id="board" doc="board"></catboat-doc></main>`;
catboat.define(
  "board-page",
  class extends HTMLElement {
    connectedCallback() {
      if (this.drawn) return;
      this.drawn = true;
      this.insertAdjacentHTML("beforebegin", HTML);
    }
  },
);
