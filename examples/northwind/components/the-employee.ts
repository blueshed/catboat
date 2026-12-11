import { define, template, Thing } from "lightsail/thing";

import { link } from "./fields.ts";

const display = template(
  `<h1 part="title"></h1><p part="links"><span part="role"></span> · reports to ` +
    `<a part="boss"></a><select part="choice" aria-label="Reports to"></select></p>` +
    `<p part="whose"></p><p part="notes"></p>` +
    `<button part="invite">Invite as a member</button>` +
    `<h2 part="heading">Who reports to them</h2>`,
);

/** One of us: their title, where they are, and whom they report to, which is the VP's to change. One who
 * isn't a member yet is invited from here, by whoever is above them. */
export class TheEmployee extends Thing {
  static observedAttributes = [
    "name",
    "title",
    "hired",
    "city",
    "country",
    "phone",
    "extension",
    "notes",
    "reports_to",
    "boss",
    "up",
    "me",
    "top",
    "member",
    "bosses",
  ];

  constructor() {
    super(display);
    this.$<HTMLSelectElement>("choice").addEventListener("change", (e) => {
      this.write({ reports_to: Number((e.target as HTMLSelectElement).value) });
    });
    // inviting is a write to who's in, as anywhere: the page writes it (`invite`)
    this.$("invite").addEventListener("click", () =>
      this.dispatchEvent(new CustomEvent("invite", { detail: this.getAttribute("name"), bubbles: true })),
    );
  }
  attributeChangedCallback() {
    const a = (k: string) => this.getAttribute(k);
    this.$("title").textContent = a("name");
    this.$("role").textContent = a("title");
    const boss = this.$<HTMLAnchorElement>("boss");
    boss.textContent = a("boss") ?? "nobody";
    link(boss, a("up") === "1" ? `employee/${a("reports_to")}` : null);
    // who reports to whom: a choice for the VP, else the name of whom they report to
    const select = this.$<HTMLSelectElement>("choice");
    const bosses = JSON.parse(a("bosses") ?? "[]") as { id: number; name: string }[];
    select.replaceChildren(
      ...bosses.map((b) =>
        Object.assign(document.createElement("option"), { value: String(b.id), textContent: b.name }),
      ),
    );
    select.value = a("reports_to") ?? "";
    // the VP reports to nobody, and that isn't a choice
    select.hidden = a("top") !== "1" || !a("reports_to");
    boss.hidden = !select.hidden;
    // each particular whole on its line: it breaks between them, never inside a phone number or a date
    const bits = [
      [a("city"), a("country")].filter(Boolean).join(", "),
      a("phone") && `${a("phone")}${a("extension") ? ` ext. ${a("extension")}` : ""}`,
      a("hired") && `hired ${a("hired")}`,
    ].filter(Boolean) as string[];
    this.$("whose").replaceChildren(
      ...bits.flatMap((bit, n) => {
        const span = Object.assign(document.createElement("span"), { textContent: bit });
        span.setAttribute("part", "bit");
        return n ? [" · ", span] : [span];
      }),
    );
    this.$("notes").textContent = a("notes");
    this.$("invite").hidden = a("member") === "1" || a("me") === "1";
  }
}
define("the-employee", TheEmployee);
