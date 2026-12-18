// The page at /clock: a clock, where Zurich's is.
import { define } from "catboat/thing";
const HTML = `<main class="clock"><a-clock data-zone="Europe/Zurich"></a-clock></main>`;
define(
  "clock-page",
  class extends HTMLElement {
    connectedCallback() {
      if (this.drawn) return;
      this.drawn = true;
      this.insertAdjacentHTML("beforebegin", HTML);
    }
  },
);
