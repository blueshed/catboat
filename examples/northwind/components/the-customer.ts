import { define, template } from "catboat/thing";

import { field, Fields } from "./fields.ts";

const display = template(
  `<h1 part="title"></h1><p part="links"><span part="code"></span>` +
    `<button part="control copy">Copy their link</button></p>` +
    `<div part="fields">${field("name", "Company")}${field("contact", "Contact")}${field("title", "Title")}` +
    `${field("address", "Address")}${field("city", "City")}${field("postal", "Postcode")}` +
    `${field("country", "Country")}${field("phone", "Phone")}</div>`,
);

/** A customer: where they are and who to ask for, kept by us and by the customer. Their name is ours to say,
 * and their own link ours to give (`path`). */
export class TheCustomer extends Fields {
  constructor() {
    super(display);
    this.$("copy").addEventListener("click", () => this.copy());
  }
  render() {
    this.$("title").textContent = this.field("name");
    this.$("code").textContent = this.getAttribute("key");
    // their link is ours alone to see (an agent is told none), and so is their name to change
    const ours = this.field("path") != null;
    this.$("copy").hidden = !ours;
    this.fill(true);
    this.root.querySelector<HTMLInputElement>(`[data-key="name"]`)!.readOnly = !ours;
  }
}
define("the-customer", TheCustomer);
