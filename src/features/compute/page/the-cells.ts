// The panel of a member's compute, which a page places and opens (`show()`): a card for each of their cells, in the order of
// their names, and then for each that another member shares with them, to read, with how a formula names it.
//
//   <the-cells id="cells"></the-cells>
//   <button slot="mine" onclick="cells.show()">Compute</button>
import type { CatboatDoc } from "../../../runtime/page/catboat-doc.ts";
import { define } from "../../../runtime/page/thing.ts";
import { Cards } from "./the-cell.ts"; // also defines `<the-cell>`, for a page that imports this alone

const HTML = `<dialog part="panel" aria-labelledby="title"><div>
  <h2 id="title">Compute</h2>
  <p>A cell holds a value, works one out from other cells, or brings one in: the time, the weather, a share price, an answer from Claude. When a cell changes, whatever is worked out from it changes too. You can share a cell, and use what others share with you. Your agent can set these up for you: just ask.</p>
  <ul id="cells"></ul>
  <p id="none" hidden>None yet.</p>
  <p id="why" role="status"></p>
  <form method="dialog" class="answers"><button id="add" type="button" class="does">Add a cell</button><button id="close">Close</button></form>
</div></dialog>`;

export class TheCells extends Cards {
  /** The cells that other members share (`cells/*`). */
  #sharedByOthers?: CatboatDoc;

  constructor() {
    super(HTML);
    this.$("add").addEventListener("click", () => this.editing());
    // a closed panel draws nothing, so that no code runs. A browser says that it closed a moment later, and by then it may be
    // open again
    const panel = this.$<HTMLDialogElement>("panel");
    panel.addEventListener("close", () => {
      if (!panel.open) this.clear();
    });
  }

  /** Open the panel, and keep it up to date while it is open. */
  show() {
    const panel = this.$<HTMLDialogElement>("panel");
    panel.showModal();
    const draw = () => {
      if (!panel.open || !this.doc || !this.#sharedByOthers) return;
      this.list([...this.told(this.doc), ...this.told(this.#sharedByOthers)]);
    };
    this.doc ??= this.opened("cells", draw);
    this.#sharedByOthers ??= this.opened("cells/*", draw);
    draw();
  }

  protected empty(none: boolean) {
    this.$("none").hidden = !none;
  }
}
define("the-cells", TheCells);
