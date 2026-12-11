import { define, template } from "lightsail/thing";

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
  static observedAttributes = [
    "name",
    "contact",
    "title",
    "address",
    "city",
    "postal",
    "country",
    "phone",
    "homepage",
    "mine",
  ];

  constructor() {
    super(display);
  }
  attributeChangedCallback() {
    this.$("title").textContent = this.getAttribute("name");
    this.fill(this.getAttribute("mine") === "1");
  }
}
define("the-supplier", TheSupplier);
