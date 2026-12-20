// The page at /headcount: how many each member brings, and everyone's together, worked out by a formula that is
// each member's own to say (`catboat/the-compute`). Nothing of it is SQL: it is the member's compute.
import { compute } from "catboat/the-compute";
import { define } from "catboat/thing";
const TOTAL = "Object.values({/*/guests}).reduce((a, n) => a + n, 0)";
const HTML = `<main class="headcount">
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
      this.querySelector("#bring").addEventListener("change", () => this.querySelector("#bring").requestSubmit());
      this.querySelector("#bring").addEventListener("submit", (e) => {
        e.preventDefault();
        void this.#said(this.me?.set("~/guests", Number(this.querySelector("#guests").value)));
      });
      this.querySelector("#working").addEventListener("submit", (e) => {
        e.preventDefault();
        void this.#said(this.me?.def("~/total", this.querySelector("#formula").value.trim()));
      });
      void this.#start();
    }
    /** Say why, where something asked of compute is refused; say nothing once it is done. */
    async #said(asked) {
      if (!this.me) return;
      const why = this.querySelector("#why");
      try {
        await asked;
        why.textContent = (await this.me.ls("~/total"))[0]?.error ?? "";
      } catch (e) {
        why.textContent = e.message;
      }
    }
    async #start() {
      const $ = (id) => this.querySelector(`#${id}`);
      try {
        const me = (this.me = await compute());
        // what I bring is mine, and everyone may see it; what each other member brings is looked at, so the
        // pattern in my formula holds it, and kept as they change it
        if ((await me.get("~/guests")) === undefined) await me.set("~/guests", 0);
        await me.share("~/guests", "*");
        const members = document.getElementById("members");
        const look = () => {
          for (const m of members?.querySelectorAll("[key]") ?? [])
            if (m.getAttribute("key") !== me.name) me.get(`/${m.getAttribute("key")}/guests`).catch(() => {});
        };
        look();
        members?.addEventListener("changed", look);
        // a member's formula is theirs: one who has none is given everyone's together, to change as they like
        if ((await me.get("~/total")) === undefined) await me.def("~/total", TOTAL);
        $("guests").value = String(await me.get("~/guests"));
        $("formula").value = (await me.ls("~/total"))[0]?.fn ?? TOTAL;
        $("total").textContent = String((await me.get("~/total")) ?? "…");
        // the socket lost ends the watches: once it is back, the page starts again
        const ended = (why) => {
          $("why").textContent = why;
          members?.removeEventListener("changed", look);
          // the socket stands lost, or out, before it is in again: what starts the page again waits for in
          const back = (e) => {
            if (e.detail !== "in") return;
            removeEventListener("stands", back);
            void this.#start();
          };
          addEventListener("stands", back);
        };
        await me.watch("~/total", (n) => ($("total").textContent = String(n ?? "…")), ended);
        await me.watch("~/guests", (n) => document.activeElement !== $("guests") && ($("guests").value = String(n)));
        // a formula kept with the error it ran into holds its last total: opened again, the page says why
        $("why").textContent = (await me.ls("~/total"))[0]?.error ?? "";
      } catch (e) {
        $("why").textContent = e.message;
      }
    }
  },
);
