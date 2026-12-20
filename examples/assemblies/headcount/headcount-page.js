// The page at /headcount: how many each member brings, and everyone's together, worked out by a formula that is
// each member's own to say. Nothing of it is SQL: it is the member's cells, read and written as the `cells` doc
// (`catboat/compute`), kept up as it changes, the socket lost and back included.
import { define } from "catboat/thing";
const TOTAL = "Object.values({/*/guests}).reduce((a, n) => a + n, 0)";
const HTML = `<main class="headcount">
<catboat-doc id="mine" doc="cells" hidden></catboat-doc>
<h1>Headcount</h1>
<form id="bring"><label for="guests">You bring</label><input id="guests" type="number" min="0" step="1" inputmode="numeric" required /></form>
<p class="total">Everyone together <output id="total" for="guests formula">…</output></p>
<form id="working"><label for="formula">Worked out by</label><input id="formula" spellcheck="false" autocomplete="off" autocapitalize="off" required /><button>Work it out</button></form>
<p id="why" role="status"></p>
</main>`;
define(
  "headcount-page",
  class extends HTMLElement {
    connectedCallback() {
      this.setAttribute("data-catboat-page", "");
      if (this.firstChild) return;
      this.innerHTML = HTML;
      const $ = (id) => this.querySelector(`#${id}`);
      const doc = $("mine");
      const cell = (name) => [...doc.children].find((c) => c.getAttribute("key") === name)?.dataset;
      const said = (no) => ($("why").textContent = no || (cell("total")?.error ?? ""));
      // what I bring is mine, and everyone may see it; a member's total is theirs: one who has none is given
      // everyone's together, to change as they like
      let given = false;
      doc.addEventListener("changed", () => {
        const guests = cell("guests");
        const total = cell("total");
        if (!given && (!guests || !total)) {
          given = true;
          if (!guests) void doc.write("a-cell", null, { name: "guests", json: "0", shared: ["*"] }, this);
          if (!total) void doc.write("a-cell", null, { name: "total", formula: TOTAL, shared: [] }, this);
        }
        if (guests && document.activeElement !== $("guests"))
          $("guests").value = String(JSON.parse(guests.json ?? "0"));
        if (total && document.activeElement !== $("formula")) $("formula").value = total.formula ?? "";
        $("total").textContent = total?.json == null ? "…" : String(JSON.parse(total.json));
        said();
      });
      $("bring").addEventListener("change", () => $("bring").requestSubmit());
      $("bring").addEventListener("submit", async (e) => {
        e.preventDefault();
        said(await doc.write("a-cell", "guests", { json: String(Number($("guests").value)) }, this));
      });
      $("working").addEventListener("submit", async (e) => {
        e.preventDefault();
        said(await doc.write("a-cell", "total", { formula: $("formula").value.trim() }, this));
      });
    }
  },
);
