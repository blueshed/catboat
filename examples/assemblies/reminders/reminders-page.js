// The page at /reminders: mine, the soonest first, those due marked; and a form to add one, at a time of my clock.
import { define, sent } from "catboat/thing";
const HTML = `<main class="reminders column one"><h1>Reminders</h1><catboat-doc id="reminders" doc="reminders" class="rows"></catboat-doc>
<form id="remind"><input id="text" placeholder="Remind me to…" aria-label="Remind me to" required /><input id="due" type="datetime-local" aria-label="When" required /><button>Add</button></form></main>`;
define(
  "reminders-page",
  class extends HTMLElement {
    connectedCallback() {
      this.setAttribute("data-catboat-page", "");
      if (this.firstChild) return;
      this.innerHTML = HTML;
      const $ = (id) => document.getElementById(id);
      $("remind").addEventListener("submit", (e) => {
        e.preventDefault();
        // a time of the reader's clock, kept as the moment it is
        const due = new Date($("due").value).toISOString();
        void sent($("reminders").add("a-reminder", { text: $("text").value.trim(), due }), $("text"), $("due"));
      });
    }
  },
);
