import { qr } from "catboat/qr";
import { asks, define, template, Thing } from "catboat/thing";

import { money } from "./money.ts";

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
  `<style>[hidden]{display:none!important}</style>` +
    `<div part="head"><span part="title"></span><input part="name" aria-label="Order label" />` +
    `<span part="status"></span><span part="total"></span></div>` +
    `<div part="actions"><button part="action"></button><button part="link">Customer link</button>` +
    `<button part="qr">QR</button><button part="void">Void</button></div>` +
    `<dialog part="qr-dialog" aria-labelledby="qr-title"><p id="qr-title" part="qr-title"></p>` +
    `<div part="qr-code"></div><form method="dialog" part="answers"><button part="keep" value="" autofocus>Close</button></form></dialog>` +
    `${asks("Void {name}?", "Void")}`,
);

/** The order itself: editable and actionable for front of house (when it carries `path`), read-only for the customer. */
export class TheOrder extends Thing {
  static observedAttributes = ["key", "label", "status", "total", "path"];

  constructor() {
    super(display);
    this.names(this.$("name"), "label", true);
    this.$("action").addEventListener("click", () => {
      const next = NEXT[this.getAttribute("status") ?? ""];
      if (next) this.write({ status: next[1] });
    });
    this.$("link").addEventListener("click", () =>
      this.copy(this.getAttribute("label") || `Order #${this.getAttribute("key")}`),
    );
    this.$("qr").addEventListener("click", () => {
      const name = this.getAttribute("label") || `Order #${this.getAttribute("key")}`;
      const href = new URL(this.getAttribute("path")!, location.origin).href;
      this.$("qr-title").textContent = `${name} — scan to follow live`;
      this.$("qr-code").innerHTML = qr(href, `QR code for ${name}`);
      this.$<HTMLDialogElement>("qr-dialog").showModal();
    });
    this.ask(
      this.$("void"),
      { status: "void" },
      () => this.getAttribute("label") || `order #${this.getAttribute("key")}`,
    );
  }
  render() {
    const staff = this.hasAttribute("path");
    const key = this.getAttribute("key") ?? "";
    const label = this.getAttribute("label") ?? "";
    const status = this.getAttribute("status") ?? "open";
    const editable = staff && (status === "open" || status === "in");
    const title = this.$("title");
    const field = this.$<HTMLInputElement>("name");
    title.hidden = staff;
    title.textContent = label || `Order #${key}`;
    field.hidden = !staff;
    field.placeholder = `Order #${key}`;
    this.named(field, editable, "label");
    this.$("status").textContent = staff ? status : (CUSTOMER[status] ?? status);
    this.$("total").textContent = money(this.getAttribute("total"));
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
