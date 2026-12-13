// The page at /chat: the rooms in the column, and the room open beside it, with what to say at its foot.
import { route } from "catboat/route";
import { typed } from "catboat/thing";
const HTML = `<nav><h2>Rooms</h2><catboat-doc id="list"></catboat-doc><input id="new-room" placeholder="New room" aria-label="New room" /></nav>
<main id="room" hidden><a class="back">Rooms</a><catboat-doc id="here"></catboat-doc><input id="say" placeholder="Say something" aria-label="Say something" /></main>`;
catboat.define(
  "chat-page",
  class extends HTMLElement {
    connectedCallback() {
      if (this.drawn) return;
      this.drawn = true;
      this.insertAdjacentHTML("beforebegin", HTML);
      const $ = (id) => document.getElementById(id);
      route({ here: $("here"), list: $("list") }, "rooms", { room: { list: "rooms", row: "a-room" } }, (doc) => {
        $("room").hidden = !doc.startsWith("room/");
      });
      typed($("new-room"), (name) => $("list").write("a-room", null, { name }));
      typed($("say"), (text) => $("here").write("a-message", null, { text }));
    }
  },
);
