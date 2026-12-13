// The page at /dungeon: me, the board, a pad to move by, and the tale, with what to say at its foot.
import { typed } from "catboat/thing";
const HTML = `<main class="dungeon">
  <catboat-doc id="hero" doc="hero"></catboat-doc>
  <catboat-doc id="board" doc="dungeon"></catboat-doc>
  <p class="legend"><span class="lit">Lit: in sight</span> <span class="dim">Dim: seen before</span> <span class="dark">Dark: not yet seen</span></p>
  <div id="pad" role="group" aria-label="Move">
    <button data-go="0,-1" aria-label="Up">▲</button><button data-go="-1,0" aria-label="Left">◀</button>
    <button data-go="1,0" aria-label="Right">▶</button><button data-go="0,1" aria-label="Down">▼</button>
  </div>
  <div class="table"><button id="roll" aria-keyshortcuts="R">Roll a d20</button><button id="again">Begin again</button></div>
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
catboat.define(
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
        await act(me, dx, dy);
        busy = false;
      };
      const act = (me, dx, dy) => {
        const x = me.number("x") + dx;
        const y = me.number("y") + dy;
        const square = board.querySelector(`a-square[key="${x},${y}"]`);
        const monster = square?.querySelector('a-piece[what="monster"]');
        const fallen = square?.querySelector('a-piece[down="1"]');
        if (monster) return board.write("a-blow", null, { at: monster.number("key") });
        if (fallen) return board.write("a-hand", null, { at: fallen.number("key") });
        if (["door", "chest"].includes(square?.getAttribute("ground")) && !square.yes("open"))
          return square.write({ open: 1 });
        return me.write({ x, y });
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
        const dx = square.number("x") - me.number("x");
        const dy = square.number("y") - me.number("y");
        if (Math.abs(dx) + Math.abs(dy) === 1) go(dx, dy);
      });
      const tale = $("tale");
      addEventListener("keydown", (e) => {
        const to = KEYS[e.key];
        const roll = e.key === "r" || e.key === "R";
        if ((!to && !roll) || e.target.closest?.("input, textarea, dialog") || e.metaKey || e.ctrlKey || e.altKey)
          return;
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
