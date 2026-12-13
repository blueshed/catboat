// The page at /reminders: mine, the soonest first, those due marked; and a form to add one, at a time of my clock.
import { sent } from "catboat/thing";
const HTML = `<main class="reminders"><h2>Reminders</h2><catboat-doc id="reminders" doc="reminders"></catboat-doc>
<form id="remind"><input id="text" placeholder="Remind me to…" aria-label="Remind me to" required /><input id="due" type="datetime-local" aria-label="When" required /><button>Add</button></form></main>`;
catboat.define(
  "reminders-page",
  class extends HTMLElement {
    connectedCallback() {
      if (this.drawn) return;
      this.drawn = true;
      this.insertAdjacentHTML("beforebegin", HTML);
      const $ = (id) => document.getElementById(id);
      $("remind").addEventListener("submit", (e) => {
        e.preventDefault();
        // a time of the reader's clock, kept as the moment it is
        const due = new Date($("due").value).toISOString();
        void sent($("reminders").write("a-reminder", null, { text: $("text").value.trim(), due }), $("text"), $("due"));
      });
    }
  },
);
