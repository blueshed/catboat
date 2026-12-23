// The page at /chat: the rooms in the column, and the room open beside it, with what to say at its foot.
import { route } from "catboat/route";
import { define, sent } from "catboat/thing";
const HTML = `<nav class="column"><h1>Rooms</h1><catboat-doc id="list" class="links"></catboat-doc><form id="add-room"><input id="new-room" name="name" placeholder="New room" aria-label="New room" required /></form></nav>
<main id="room" class="column"><a class="back">Rooms</a><catboat-doc id="here"></catboat-doc><form id="say-form"><input id="say" name="text" placeholder="Say something" aria-label="Say something" required /></form></main>`;
define(
  "chat-page",
  class extends HTMLElement {
    connectedCallback() {
      this.setAttribute("data-catboat-page", "");
      if (this.firstChild) return;
      this.innerHTML = HTML;
      const $ = (id) => document.getElementById(id);
      route({
        places: { here: $("here"), list: $("list") },
        home: "rooms",
        beside: { room: { list: "rooms", row: "a-room" } },
      });
      $("add-room").addEventListener("submit", (e) => {
        e.preventDefault();
        const name = $("new-room").value.trim();
        if (name) void sent($("list").add("a-room", { name }), $("new-room"));
      });
      $("say-form").addEventListener("submit", (e) => {
        e.preventDefault();
        const text = $("say").value.trim();
        if (text) void sent($("here").add("a-message", { text }), $("say"));
      });
    }
  },
);
