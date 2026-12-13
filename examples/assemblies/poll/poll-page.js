// The page at /poll: the polls in the column, and the open one beside it, its choices and their votes.
import { route } from "catboat/route";
import { typed } from "catboat/thing";
const HTML = `<nav><h2>Polls</h2><catboat-doc id="list"></catboat-doc><input id="new-poll" placeholder="Ask something" aria-label="Ask something" /></nav>
<main id="poll" hidden><a class="back">Polls</a><catboat-doc id="here"></catboat-doc><input id="new-choice" placeholder="Another choice" aria-label="Another choice" /></main>`;
catboat.define(
  "poll-page",
  class extends HTMLElement {
    connectedCallback() {
      if (this.drawn) return;
      this.drawn = true;
      this.insertAdjacentHTML("beforebegin", HTML);
      const $ = (id) => document.getElementById(id);
      route({ here: $("here"), list: $("list") }, "polls", { poll: { list: "polls", row: "a-poll" } }, (doc) => {
        $("poll").hidden = !doc.startsWith("poll/");
      });
      typed($("new-poll"), (question) => $("list").write("a-poll", null, { question }));
      typed($("new-choice"), (text) => $("here").write("a-choice", null, { text }));
    }
  },
);
