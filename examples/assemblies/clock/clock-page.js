// The page at /clock: a clock, where Zurich's is.
const HTML = `<main class="clock"><a-clock zone="Europe/Zurich"></a-clock></main>`;
lightsail.define(
  "clock-page",
  class extends HTMLElement {
    connectedCallback() {
      if (this.drawn) return;
      this.drawn = true;
      this.insertAdjacentHTML("beforebegin", HTML);
    }
  },
);
