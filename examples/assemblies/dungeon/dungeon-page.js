// The page at /dungeon: me, the board, a pad to move by, and the tale, with what to say at its foot.
import { define, typed } from "catboat/thing";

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
  <input id="say" placeholder="Say something" aria-label="Say something" />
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
/** A thing's field as a number, read as the page reads any element's attribute. */
const at = (el, name) => Number(el.getAttribute(name));
define(
  "dungeon-page",
  class extends HTMLElement {
    connectedCallback() {
      if (this.drawn) return;
      this.drawn = true;
      this.insertAdjacentHTML("beforebegin", HTML);
      const $ = (id) => document.getElementById(id);
      const board = $("board");
      /** My hero does what a step that way means: strikes a monster, helps a fallen friend up, opens a door or a
       * chest, or steps there. The rules are the store's: a step it refuses is said why. One at a time: the next is
       * worked out from where the last left me, once it is answered. */
      let busy = false;
      const go = async (dx, dy) => {
        const me = board.querySelector('a-piece[mine="1"]');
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
        const monster = square?.querySelector('a-piece[what="monster"]');
        const fallen = square?.querySelector('a-piece[down="1"]');
        if (monster) return board.write("a-blow", null, { at: at(monster, "key") });
        if (fallen) return board.write("a-hand", null, { at: at(fallen, "key") });
        if (["door", "chest"].includes(square?.getAttribute("ground")) && square.getAttribute("open") !== "1")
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
        const me = board.querySelector('a-piece[mine="1"]');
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
        if (roll) tale.write("a-roll", null, {});
        else go(...to);
      });
      typed($("say"), (text) => tale.write("a-line", null, $("whisper").checked ? { text, whisper: 1 } : { text }));
      $("roll").addEventListener("click", () => tale.write("a-roll", null, {}));
      $("again").addEventListener("click", () => $("sure").showModal());
      $("sure").addEventListener("close", () => {
        if ($("sure").returnValue === "yes") tale.write("a-start", null, {});
      });
    }
  },
);
