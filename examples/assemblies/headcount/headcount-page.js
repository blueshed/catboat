// The page at /headcount: how many are coming, who brings how many, and mine to change. Nothing of it is SQL. How many
// each member brings is a cell of theirs, `guests`, shared with everyone: mine is in my `cells` doc, and the others' in
// `cells/*`. Everyone's together is a cell of mine, `total`, worked out by a formula that is mine to change, on its card
// (`catboat/the-cell`) under How it's worked out. The cells are `headcount.needs.json`'s, set up by each member in
// Needs: until mine are, the page says so, and opens Needs.
// the panel it opens, Needs: the page's own, which loads it when first opened, is this same one
import "catboat/the-cell";
import "catboat/the-needs";
import { define } from "catboat/thing";

const HTML = `<main class="headcount">
<catboat-doc id="mine" doc="cells" hidden></catboat-doc>
<catboat-doc id="theirs" doc="cells/*" hidden></catboat-doc>
<catboat-doc id="people" doc="members" hidden></catboat-doc>
<catboat-doc id="asked" doc="needs" hidden></catboat-doc>
<h1>Headcount</h1>
<p id="unset" hidden><span>Your headcount isn't set up yet: in Needs, at your avatar.</span> <button type="button" id="set-up" hidden>Set it up</button></p>
<section id="total" aria-live="polite" hidden><output id="sum"></output><p>Everyone together</p><p id="late" hidden></p></section>
<section id="who" hidden><h2>Who's bringing how many</h2><div id="shares" aria-hidden="true"></div>
<form id="bring" hidden><label for="guests">You</label><div class="step"><button type="button" id="fewer" aria-label="One fewer">−</button><input id="guests" type="number" min="0" step="1" inputmode="numeric" required /><button type="button" id="more" aria-label="One more">+</button></div></form>
<ul id="others"></ul></section>
<details class="workings" hidden><summary>How it's worked out</summary>
<p>The number at the top is a cell of yours, <code>total</code>. Its formula adds up what everyone brings. Change it, and only your number changes.</p>
<the-cell name="total"></the-cell></details>
<p id="why" role="status"></p>
</main>`;

/** What a cell holds, read: nothing, where it holds nothing yet. */
const value = (cell) => (cell?.json == null ? undefined : JSON.parse(cell.json));
/** As it is said: a number as this page's reader writes one. */
const says = (v) => (typeof v === "number" ? v.toLocaleString() : v === undefined ? "…" : JSON.stringify(v));

define(
  "headcount-page",
  class extends HTMLElement {
    connectedCallback() {
      this.setAttribute("data-catboat-page", "");
      if (this.firstChild) return;
      this.innerHTML = HTML;
      const $ = (id) => this.querySelector(`#${id}`);
      const doc = $("mine");
      const guests = $("guests");
      const cell = (name) => [...doc.children].find((c) => c.getAttribute("key") === name)?.dataset;
      const needs = document.getElementById("needs");
      if (typeof needs?.show === "function") {
        $("set-up").hidden = false;
        $("set-up").addEventListener("click", () => needs.show());
      }
      // how many of my writes are out: what I have said stands in the box until the last is in
      let out = 0;
      const draw = () => {
        const people = [...$("people").children];
        const colour = (is) => people.find(is)?.dataset.colour ?? "";
        const mine = cell("guests");
        const total = cell("total");
        const others = [...$("theirs").children]
          .map((c) => c.dataset)
          .filter((c) => c.name === "guests")
          .map((c) => ({ by: c.by, n: value(c), colour: colour((p) => p.getAttribute("key") === c.member) }));
        const me = { n: value(mine), colour: colour((p) => p.dataset.me === "1") };
        $("unset").hidden = ![...$("asked").children].some(
          (n) => n.dataset.file === "headcount.needs.json" && n.dataset.met !== "true",
        );
        // set up in Needs, as the rest is: until it is, there is nothing of mine to show or change
        $("total").hidden = this.querySelector(".workings").hidden = !total;
        $("sum").textContent = says(value(total));
        const late = total?.error ?? total?.trouble;
        $("late").hidden = late == null;
        $("late").textContent = late == null ? "" : `Not up to date: ${late}`;
        $("who").hidden = !mine && !others.length;
        $("bring").hidden = !mine;
        $("bring").dataset.colour = me.colour;
        if (mine && out === 0 && document.activeElement !== guests) guests.value = String(me.n ?? 0);
        $("others").replaceChildren(
          ...others.map(({ by, n, colour }) => {
            const li = document.createElement("li");
            li.dataset.colour = colour;
            const [name, brings] = [document.createElement("span"), document.createElement("b")];
            name.textContent = by;
            brings.textContent = says(n);
            li.append(name, brings);
            return li;
          }),
        );
        $("shares").replaceChildren(
          ...[me, ...others]
            .filter(({ n }) => n > 0)
            .map(({ n, colour }) => {
              const share = document.createElement("span");
              share.dataset.colour = colour;
              share.style.flexGrow = n;
              return share;
            }),
        );
      };
      for (const each of [doc, $("theirs"), $("people"), $("asked")]) each.addEventListener("changed", draw);
      const write = async () => {
        if (!$("bring").reportValidity()) return;
        out++;
        const no = await doc.write("a-cell", "guests", { json: String(Number(guests.value)) }, this);
        out--;
        $("why").textContent = no;
        draw();
      };
      // Enter gives the field's change and then the form's submit: it is written once, by the change
      $("bring").addEventListener("submit", (e) => e.preventDefault());
      $("bring").addEventListener("change", write);
      for (const [button, by] of [
        ["fewer", -1],
        ["more", 1],
      ])
        $(button).addEventListener("click", () => {
          const to = Math.max(0, Number(guests.value) + by);
          if (to === Number(guests.value)) return;
          guests.value = String(to);
          write();
        });
    }
  },
);
