// The page at /clock: a clock, where Zurich's is.
import { define } from "catboat/thing";
const HTML = `<main class="clock"><a-clock data-zone="Europe/Zurich"></a-clock></main>`;
define(
  "clock-page",
  class extends HTMLElement {
    connectedCallback() {
      this.setAttribute("data-catboat-page", "");
      if (this.firstChild) return;
      this.innerHTML = HTML;
    }
  },
);
