// The page at /clock: a clock, where Zurich's is.
const HTML = `<main class="clock"><a-clock data-zone="Europe/Zurich"></a-clock></main>`;
catboat.define(
  "clock-page",
  class extends HTMLElement {
    connectedCallback() {
      if (this.drawn) return;
      this.drawn = true;
      this.insertAdjacentHTML("beforebegin", HTML);
    }
  },
);
