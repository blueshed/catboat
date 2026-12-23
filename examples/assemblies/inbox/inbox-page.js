// The page at /inbox: the letters sent to me, the newest first; and who to write to (who's in) and what.
import { define, sent } from "catboat/thing";
const HTML = `<main class="inbox column one"><h1>Inbox</h1><catboat-doc id="inbox" doc="inbox" class="rows"></catboat-doc>
<form id="send"><input id="to" list="people" placeholder="To" aria-label="To" required /><datalist id="people"></datalist><input id="text" placeholder="Write to them" aria-label="What to write" required /><button>Send</button></form></main>`;
define(
  "inbox-page",
  class extends HTMLElement {
    connectedCallback() {
      this.setAttribute("data-catboat-page", "");
      if (this.firstChild) return;
      this.innerHTML = HTML;
      const $ = (id) => document.getElementById(id);
      // who a letter can go to: who's in, as the page's corner has them, but me and the agents
      $("to").addEventListener("focus", () =>
        $("people").replaceChildren(
          ...[...document.querySelectorAll(`a-member:not([data-me="1"]):not([data-agent="1"])`)].map((m) =>
            Object.assign(new Option(), { value: m.getAttribute("data-name") }),
          ),
        ),
      );
      $("send").addEventListener("submit", (e) => {
        e.preventDefault();
        void sent($("inbox").add("a-letter", { to: $("to").value.trim(), text: $("text").value.trim() }), $("text"));
      });
    }
  },
);
