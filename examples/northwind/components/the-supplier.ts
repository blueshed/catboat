import { define, template } from "catboat/thing";

import { field, Fields } from "./fields.ts";

const display = template(
  `<h1 part="title"></h1>` +
    `<div part="fields">${field("name", "Company")}${field("contact", "Contact")}${field("title", "Their title")}` +
    `${field("address", "Address")}${field("city", "City")}${field("postal", "Postcode")}` +
    `${field("country", "Country")}${field("phone", "Phone")}${field("homepage", "Homepage")}</div>` +
    `<h2 part="heading">What they supply</h2>`,
);

/** A supplier: who to ask for and where, kept by the VP and a manager. */
export class TheSupplier extends Fields {
  constructor() {
    super(display);
  }
  render() {
    this.$("title").textContent = this.field("name");
    this.fill(this.yes("mine"));
  }
}
define("the-supplier", TheSupplier);
