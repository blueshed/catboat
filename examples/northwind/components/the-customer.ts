import { define, template } from "lightsail/thing";

import { field, Fields } from "./fields.ts";

const display = template(
  `<h1 part="title"></h1><p part="links"><span part="code"></span>` +
    `<button part="copy">Copy their link</button></p>` +
    `<div part="fields">${field("name", "Company")}${field("contact", "Contact")}${field("title", "Their title")}` +
    `${field("address", "Address")}${field("city", "City")}${field("postal", "Postcode")}` +
    `${field("country", "Country")}${field("phone", "Phone")}</div>`,
);

/** A customer: where they are and who to ask for, kept by us and by the customer. Their name is ours to say,
 * and their own link ours to give (`path`). */
export class TheCustomer extends Fields {
  static observedAttributes = [
    "key",
    "name",
    "contact",
    "title",
    "address",
    "city",
    "postal",
    "country",
    "phone",
    "path",
  ];

  constructor() {
    super(display);
    this.$("copy").addEventListener("click", () => this.copy());
  }
  attributeChangedCallback() {
    this.$("title").textContent = this.getAttribute("name");
    this.$("code").textContent = this.getAttribute("key");
    // their link is ours alone to see (an agent is told none), and so is their name to change
    const ours = this.hasAttribute("path");
    this.$("copy").hidden = !ours;
    this.fill(true);
    this.root.querySelector<HTMLInputElement>(`[data-key="name"]`)!.readOnly = !ours;
  }
}
define("the-customer", TheCustomer);
