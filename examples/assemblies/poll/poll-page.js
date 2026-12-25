// The page at /poll: the polls in the column, and the open one beside it, its choices and their votes.
import { route } from "catboat/route";
import { adds, define } from "catboat/thing";
const HTML = `<nav class="column"><h1>Polls</h1><catboat-doc id="list" class="links"></catboat-doc><form id="add-poll"><input id="new-poll" name="question" placeholder="Ask something" aria-label="Ask something" required /></form></nav>
<main id="poll" class="column"><a class="back">Polls</a><catboat-doc id="here"></catboat-doc><form id="add-choice"><input id="new-choice" name="text" placeholder="Another choice" aria-label="Another choice" required /></form></main>`;
define(
  "poll-page",
  class extends HTMLElement {
    connectedCallback() {
      this.setAttribute("data-catboat-page", "");
      if (this.firstChild) return;
      this.innerHTML = HTML;
      const $ = (id) => document.getElementById(id);
      route({
        places: { here: $("here"), list: $("list") },
        home: "polls",
        beside: { poll: { list: "polls", row: "a-poll" } },
      });
      adds($("add-poll"), (says) => $("list").add("a-poll", says));
      adds($("add-choice"), (says) => $("here").add("a-choice", says));
    }
  },
);
