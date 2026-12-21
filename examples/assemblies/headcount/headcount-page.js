// The page at /headcount: how many each member brings, and everyone's together, worked out by a formula that is
// each member's own to say. Nothing of it is SQL: it is the member's cells, read and written as the `cells` doc
// (`catboat/compute`), kept up as it changes, the socket lost and back included. The cells are `headcount.needs.json`'s,
// set up by each member in Needs; until they are, the page says so, and opens Needs.
// the panel it opens, Needs: the page's own, which loads it when first opened, is this same one
import "catboat/the-needs";
import { define } from "catboat/thing";
const HTML = `<main class="headcount">
<catboat-doc id="mine" doc="cells" hidden></catboat-doc>
<catboat-doc id="asked" doc="needs" hidden></catboat-doc>
<h1>Headcount</h1>
<p id="unset" hidden>Your headcount isn't set up yet: in Needs, at your avatar. <button type="button" id="set-up" hidden>Set it up</button></p>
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
      // what I bring is mine, and everyone may see it; a member's total is theirs, set up as everyone's together, to
      // change as they like
      const needs = document.getElementById("needs");
      if (typeof needs?.show === "function") {
        $("set-up").hidden = false;
        $("set-up").addEventListener("click", () => needs.show());
      }
      const draw = () => {
        const guests = cell("guests");
        const total = cell("total");
        $("unset").hidden = ![...$("asked").children].some(
          (n) => n.dataset.file === "headcount.needs.json" && n.dataset.met !== "true",
        );
        if (guests && document.activeElement !== $("guests"))
          $("guests").value = String(JSON.parse(guests.json ?? "0"));
        if (total && document.activeElement !== $("formula")) $("formula").value = total.formula ?? "";
        $("total").textContent = total?.json == null ? "…" : String(JSON.parse(total.json));
        said();
      };
      for (const each of [doc, $("asked")]) each.addEventListener("changed", draw);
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
