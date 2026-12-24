// The member's compute, composed: their cells, as one element a page places and opens (`show()`), a panel of its own
// over the page, reading and writing the member's `cells` doc (`catboat/compute`), in name order; and after them what
// other members share with them (`cells/*`), to read, each with how a formula names it. Each cell is a card
// (`catboat/the-cell`), its front showing it and its back changing it. Add a cell opens a new card on its back. Blank
// opens the panel from the avatar's panel (`the-members`, `slot="mine"`), beside the credentials.
//
//   <the-cells id="cells"></the-cells>
//   <button slot="mine" onclick="cells.show()">Compute</button>
import type { CatboatDoc } from "./catboat-doc.ts";
import { Cards } from "./the-cell.ts";
import { define } from "./thing.ts";

const HTML = `<dialog part="panel" aria-labelledby="title"><div>
  <h2 id="title">Compute</h2>
  <p>A cell holds a value, works one out from other cells, or brings one in: the time, the weather, a share price, an answer from Claude. When a cell changes, whatever is worked out from it changes too. You can share a cell, and use what others share with you. Your agent can set these up for you: just ask.</p>
  <ul id="cells"></ul>
  <p id="none" hidden>None yet.</p>
  <p id="why" role="status"></p>
  <form method="dialog" class="answers"><button id="add" type="button" class="does">Add a cell</button><button id="close">Close</button></form>
</div></dialog>`;

export class TheCells extends Cards {
  /** What other members share with the member. */
  #theirs?: CatboatDoc;

  constructor() {
    super(HTML);
    this.$("add").addEventListener("click", () => this.editing());
    // closed, its code stops, and each card is drawn afresh as it opens again. A browser says it closed a moment after:
    // one opened again by then goes on as it is
    const panel = this.$<HTMLDialogElement>("panel");
    panel.addEventListener("close", () => {
      if (!panel.open) this.clear();
    });
  }

  /** Open the panel over the page, with the cells as they are, kept up as they change while it is open: closed, nothing
   * is drawn, so no code runs. */
  show() {
    const panel = this.$<HTMLDialogElement>("panel");
    panel.showModal();
    const draw = () => {
      if (panel.open && this.doc && this.#theirs) this.list([...this.told(this.doc), ...this.told(this.#theirs)]);
    };
    this.doc ??= this.opened("cells", draw);
    this.#theirs ??= this.opened("cells/*", draw);
    draw();
  }

  protected empty(none: boolean) {
    this.$("none").hidden = !none;
  }
}
define("the-cells", TheCells);
