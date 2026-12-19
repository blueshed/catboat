// The page at /dungeon: me, the board, a pad to move by, and the tale, with what to say at its foot.
import { define, sent } from "catboat/thing";

import { spriteUrl } from "./dungeon-art.js";
const HTML = `<main class="dungeon">
  <catboat-doc id="hero" doc="hero"></catboat-doc>
  <catboat-doc id="board" doc="dungeon"></catboat-doc>
  <p class="legend"><span class="lit">Lit: in sight</span> <span class="dim">Dim: seen before</span> <span class="dark">Dark: not yet seen</span></p>
  <div id="pad" role="group" aria-label="Move">
    <button data-go="0,-1" aria-label="Up">▲</button><button data-go="-1,0" aria-label="Left">◀</button>
    <button data-go="1,0" aria-label="Right">▶</button><button data-go="0,1" aria-label="Down">▼</button>
  </div>
  <div class="table"><button id="roll" aria-keyshortcuts="R"><img alt="" src="${spriteUrl("d20")}" />Roll a d20</button><button id="again">Begin again</button></div>
  <catboat-doc id="tale" doc="tale"></catboat-doc>
  <form id="say-form"><input id="say" name="text" placeholder="Say something" aria-label="Say something" required /></form>
  <label id="secret"><input type="checkbox" id="whisper" /> Whisper it to the master</label>
  <dialog id="sure" aria-labelledby="sure-asks"><form method="dialog"><p id="sure-asks">Begin again? The dungeon goes back as it was, and every hero to the stairs, with nothing.</p>
    <p class="answers"><button value="">Not now</button><button value="yes" class="sure" autofocus>Begin again</button></p></form></dialog>
</main>`;
/** Where arrows and WASD go; R rolls. */
const KEYS = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  w: [0, -1],
  s: [0, 1],
  a: [-1, 0],
  d: [1, 0],
};
/** A thing's key or field as a number. */
const at = (el, name) => Number(el.getAttribute(name === "key" ? "key" : `data-${name}`));
define(
  "dungeon-page",
  class extends HTMLElement {
    connectedCallback() {
      this.setAttribute("data-catboat-page", "");
      if (this.firstChild) return;
      this.innerHTML = HTML;
      const $ = (id) => document.getElementById(id);
      const board = $("board");
      /** My hero does what a step that way means: strikes a monster, helps a fallen friend up, opens a door or a
       * chest, or steps there. The rules are the store's: a step it refuses is said why. One at a time: the next is
       * worked out from where the last left me, once it is answered. */
      let busy = false;
      const go = async (dx, dy) => {
        const me = board.querySelector('a-piece[data-mine="1"]');
        if (!me || busy) return;
        busy = true;
        try {
          await act(me, dx, dy);
        } finally {
          busy = false;
        }
      };
      // each written through the board's doc, by kind and key
      const act = (me, dx, dy) => {
        const x = at(me, "x") + dx;
        const y = at(me, "y") + dy;
        const square = board.querySelector(`a-square[key="${x},${y}"]`);
        const monster = square?.querySelector('a-piece[data-what="monster"]');
        const fallen = square?.querySelector('a-piece[data-down="1"]');
        if (monster) return board.add("a-blow", { at: at(monster, "key") });
        if (fallen) return board.add("a-hand", { at: at(fallen, "key") });
        if (["door", "chest"].includes(square?.getAttribute("data-ground")) && square.getAttribute("data-open") !== "1")
          return board.write("a-square", square.getAttribute("key"), { open: 1 });
        return board.write("a-piece", at(me, "key"), { x, y });
      };
      $("pad").addEventListener("click", (e) => {
        const to = e.target.closest("[data-go]")?.dataset.go;
        if (to) go(...to.split(",").map(Number));
      });
      // a tap on a square beside me is a step that way
      board.addEventListener("click", (e) => {
        const square = e.target.closest("a-square");
        const me = board.querySelector('a-piece[data-mine="1"]');
        if (!square || !me) return;
        const dx = at(square, "x") - at(me, "x");
        const dy = at(square, "y") - at(me, "y");
        if (Math.abs(dx) + Math.abs(dy) === 1) go(dx, dy);
      });
      const tale = $("tale");
      // keys typed into a field are its own, wherever it is: in a shadow root too (who's in, a name being changed),
      // where the event reaches here from the element that holds it, so its path is read, not its target
      addEventListener("keydown", (e) => {
        const to = KEYS[e.key];
        const roll = e.key === "r" || e.key === "R";
        const typing = e.composedPath().some((n) => n instanceof Element && n.matches("input, textarea, dialog"));
        if ((!to && !roll) || typing || e.metaKey || e.ctrlKey || e.altKey) return;
        e.preventDefault();
        if (roll) tale.add("a-roll", {});
        else go(...to);
      });
      $("say-form").addEventListener("submit", (e) => {
        e.preventDefault();
        const text = $("say").value.trim();
        if (text) void sent(tale.add("a-line", $("whisper").checked ? { text, whisper: 1 } : { text }), $("say"));
      });
      $("roll").addEventListener("click", () => tale.add("a-roll", {}));
      $("again").addEventListener("click", () => $("sure").showModal());
      $("sure").addEventListener("close", () => {
        if ($("sure").returnValue === "yes") tale.add("a-start", {});
      });
    }
  },
);
