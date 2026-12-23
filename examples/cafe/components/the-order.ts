import { qrDialog, showQr } from "catboat/qr";
import { asks, define, template, Thing } from "catboat/thing";

import { called, money, STANDS } from "./said.ts";

/** How it stands, as its customer is told it. */
const CUSTOMER: Record<string, string> = {
  open: "Preparing",
  in: "Preparing",
  fired: "Preparing",
  up: "Ready",
  run: "Served",
  paid: "Served",
  void: "Voided",
};
const NEXT: Record<string, [string, string]> = {
  open: ["Ring in", "in"],
  up: ["Run", "run"],
  run: ["Take money", "paid"],
};

const display = template(
  `<span part="title head"></span><input part="name head" aria-label="Order label" /><span part="total head"></span>` +
    `<span part="status"></span>` +
    `<div part="actions"><button part="action"></button><button part="pill link">Customer link</button>` +
    `<button part="pill qr">QR</button><button part="pill void">Void</button></div>${qrDialog()}${asks("Void {name}?", "Void")}`,
);

/** The order itself: editable and actionable for front of house (when it carries `path`), read-only for the customer. */
export class TheOrder extends Thing {
  constructor() {
    super(display);
    this.setName(this.$("name"), "label", true);
    this.$("action").addEventListener("click", () => {
      const next = NEXT[this.field("status") ?? ""];
      if (next) void this.write({ status: next[1] });
    });
    this.$("link").addEventListener("click", () => this.copy(this.#called()));
    this.$("qr").addEventListener("click", () => {
      const name = this.#called();
      const href = new URL(this.field("path")!, location.origin).href;
      showQr(this.root, href, `${name} — scan to follow live`, `QR code for ${name}`);
    });
    this.ask(this.$("void"), { status: "void" }, () => this.field("label") || `order #${this.getAttribute("key")}`);
  }
  #called() {
    return called(this.field("label"), this.getAttribute("key"));
  }
  render() {
    const staff = this.field("path") != null;
    const status = this.field("status") ?? "open";
    const editable = staff && (status === "open" || status === "in");
    const title = this.$("title");
    const field = this.$<HTMLInputElement>("name");
    title.hidden = staff;
    title.textContent = this.#called();
    field.hidden = !staff;
    field.placeholder = called(null, this.getAttribute("key"));
    this.nameOf(field, editable, "label");
    this.$("status").textContent = (staff ? STANDS : CUSTOMER)[status] ?? status;
    this.$("total").textContent = money(this.field("total"));
    this.$("actions").hidden = !staff;
    this.$("link").hidden = !staff;
    this.$("qr").hidden = !staff;
    const next = NEXT[status];
    const action = this.$("action");
    action.hidden = !next;
    action.textContent = next ? next[0] : "";
    this.$("void").hidden = !editable;
  }
}
define("the-order", TheOrder);
