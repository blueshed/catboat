// The page at /poll: the polls in the column, and the open one beside it, its choices and their votes.
import { route } from "catboat/route";
import { sent } from "catboat/thing";
const HTML = `<nav><h2>Polls</h2><catboat-doc id="list"></catboat-doc><form id="add-poll"><input id="new-poll" name="question" placeholder="Ask something" aria-label="Ask something" required /></form></nav>
<main id="poll" hidden><a class="back">Polls</a><catboat-doc id="here"></catboat-doc><form id="add-choice"><input id="new-choice" name="text" placeholder="Another choice" aria-label="Another choice" required /></form></main>`;
catboat.define(
  "poll-page",
  class extends HTMLElement {
    connectedCallback() {
      if (this.drawn) return;
      this.drawn = true;
      this.insertAdjacentHTML("beforebegin", HTML);
      const $ = (id) => document.getElementById(id);
      route({
        places: { here: $("here"), list: $("list") },
        home: "polls",
        beside: { poll: { list: "polls", row: "a-poll" } },
        opened: (doc) => {
          $("poll").hidden = !doc.startsWith("poll/");
        },
      });
      $("add-poll").addEventListener("submit", (e) => {
        e.preventDefault();
        const question = $("new-poll").value.trim();
        if (question) void sent($("list").add("a-poll", { question }), $("new-poll"));
      });
      $("add-choice").addEventListener("submit", (e) => {
        e.preventDefault();
        const text = $("new-choice").value.trim();
        if (text) void sent($("here").add("a-choice", { text }), $("new-choice"));
      });
    }
  },
);
