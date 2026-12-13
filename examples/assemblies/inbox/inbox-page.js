// The page at /inbox: the letters sent to me, the newest first; and who to write to (who's in) and what.
import { sent } from "catboat/thing";
const HTML = `<main class="inbox"><catboat-doc id="inbox" doc="inbox"></catboat-doc>
<form id="send"><input id="to" list="people" placeholder="To" aria-label="To" required /><datalist id="people"></datalist><input id="text" placeholder="Write to them" aria-label="What to write" required /><button>Send</button></form></main>`;
catboat.define(
  "inbox-page",
  class extends HTMLElement {
    connectedCallback() {
      if (this.drawn) return;
      this.drawn = true;
      this.insertAdjacentHTML("beforebegin", HTML);
      const $ = (id) => document.getElementById(id);
      // who a letter can go to: who's in, as the page's corner has them, but me and the agents
      $("to").addEventListener("focus", () =>
        $("people").replaceChildren(
          ...[...document.querySelectorAll(`a-member:not([me="1"]):not([agent="1"])`)].map((m) =>
            Object.assign(new Option(), { value: m.getAttribute("name") }),
          ),
        ),
      );
      $("send").addEventListener("submit", (e) => {
        e.preventDefault();
        void sent(
          $("inbox").write("a-letter", null, { to: $("to").value.trim(), text: $("text").value.trim() }),
          $("text"),
        );
      });
    }
  },
);
