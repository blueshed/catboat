// Northwind's staff page in happy-dom against the real server, as the VP: each route opens its doc in the
// one place, and each thing is drawn and written where it stands.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";

import { northwind } from "../../examples/northwind/server.ts";
import { browser, enter, leave, part, type, until } from "../dom.ts";

const { db, server } = northwind(":memory:", 0, "foo");
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const here = () => $("#here");
const list = () => $("#list");
const said = () => $("#no").textContent;
const submit = (id: string, fields: Record<string, string>) => {
  for (const [name, value] of Object.entries(fields)) $<HTMLInputElement>(`#${id} [name="${name}"]`).value = value;
  $(`#${id}`).dispatchEvent(new Event("submit", { cancelable: true }));
};
/** Go to a route, and wait for its doc to be there: a list's, or one thing's, by that thing (the last one's
 * is gone). */
async function go(route: string, first: string) {
  location.hash = route;
  const key = route.split("/")[2];
  await until(() => $(`main catboat-doc > ${first}${key ? `[key="${key}"]` : ""}`), route);
}
/** Write in a field as someone does: its words, then it is changed. */
const change = (field: HTMLInputElement | HTMLSelectElement, value: string) => {
  field.value = value;
  field.dispatchEvent(new Event("change"));
};
const field = (thing: Element, key: string) =>
  thing.shadowRoot!.querySelector<HTMLInputElement>(`[data-key="${key}"]`)!;

beforeAll(async () => {
  enter(`http://localhost:${server.port}/`);
  const html = await Bun.file(new URL("../../examples/northwind/index.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(
    html.indexOf("<body") + html.slice(html.indexOf("<body")).indexOf(">") + 1,
    html.indexOf("<script"),
  );
  document.body.dataset.route = "orders";
  browser.link = "foo";
  await import("../../examples/northwind/page.ts");
  await until(() => $("the-members a-member"), "who's in");
  await until(() => list().children.length === 830, "the orders");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
});

test("orders: newest first, and one taken goes to the top; Me is the employee I am", async () => {
  const first = list().firstElementChild!;
  expect([first.getAttribute("key"), part(first, "words").textContent, part(first, "state").textContent]).toEqual([
    "11077",
    "Rattlesnake Canyon Grocery",
    "not shipped",
  ]);
  expect(part(list().lastElementChild, "state").textContent).toBe("shipped 1996-07-16");
  expect(part<HTMLAnchorElement>(first, "open").getAttribute("href")).toBe("#/order/11077");
  expect($<HTMLAnchorElement>("#me").getAttribute("href")).toBe("#/employee/2");
  expect($("nav a[aria-current]").textContent).toBe("Orders");

  // nothing is sent while a field it needs is empty
  submit("take-order", { customer: "" });
  submit("take-order", { customer: "NOONE" });
  await until(() => said() === "no such customer", "refused");
  submit("take-order", { customer: "vinet" });
  await until(() => list().firstElementChild!.getAttribute("key") === "11078", "taken, at the top");
  expect(said()).toBe("");
  submit("take-order", { customer: "ALFKI" });
  await until(() => list().firstElementChild!.getAttribute("key") === "11079", "and the next");
  expect(part(list().children[1], "whose").textContent).toStartWith("#11078 · Andrew Fuller · ");
});

test("an order: its lines chosen from the products, changed and taken off; asked before it ships", async () => {
  await go("#/order/11078", "the-order");
  const order = $("#here > the-order");
  expect(part(order, "title").textContent).toBe("Order 11078");
  // beside it, the orders, still open: its row marked, and the way back to them (on a phone) named
  expect(list().getAttribute("doc")).toBe("orders");
  expect([...document.head.querySelectorAll("style")].at(-1)!.textContent).toBe(
    `#list an-order[key="11078"]::part(open) { background: var(--open-row); }`,
  );
  expect([$(".back").getAttribute("href"), $(".back").textContent]).toEqual(["#/orders", "Orders"]);
  expect(part<HTMLAnchorElement>(order, "customer").getAttribute("href")).toBe("#/customer/VINET");
  expect(part<HTMLAnchorElement>(order, "by").getAttribute("href")).toBe("#/employee/2");
  expect(part(order, "ship").hidden).toBe(false);
  // the products are open beside it, and a line's product is chosen from those not discontinued
  const sold = db.query<{ n: number }, []>(`select count(*) n from product where not discontinued`).get()!.n;
  await until(() => $("#choices").children.length === sold, "the products to choose from");

  submit("add-line", { product: "Moonshine", qty: "" });
  await until(() => said() === "Moonshine isn't one of our products", "refused");
  submit("add-line", { product: "Chai", qty: "" });
  await until(() => said() === "a discontinued product can't be ordered", "refused");
  submit("add-line", { product: "Queso Cabrales", qty: "" });
  submit("add-line", { product: "Tofu", qty: "3" });
  await until(() => here().querySelectorAll("an-order-line").length === 2, "two lines");
  const line = $(`#here > an-order-line[key="11"]`);
  expect([part(line, "words").textContent, part(line, "price").textContent, part(line, "figure").textContent]).toEqual([
    "Queso Cabrales",
    "$21.00",
    "$21.00",
  ]);
  expect(part<HTMLAnchorElement>(line, "words").getAttribute("href")).toBe("#/product/11");

  // how many, and any discount: written as they're changed; Return is done with the field
  const qty = part<HTMLInputElement>(line, "qty");
  change(qty, "12");
  await until(() => line.getAttribute("data-qty") === "12", "twelve");
  change(qty, "twelve");
  expect(qty.value).toBe("12");
  type(qty, "12", "Enter");
  change(part<HTMLInputElement>(line, "discount"), "5");
  await until(() => part(line, "figure").textContent === "$239.40", "less 5%");
  // and 3 Tofu at $23.25
  expect(part(order, "figure").textContent).toBe("$309.15");
  // one write, heard by both docs: the order's row in the list beside it comes to the same
  await until(() => part($(`#list > an-order[key="11078"]`), "figure").textContent === "$309.15", "heard beside");
  // × takes a line off
  part($(`#here > an-order-line[key="14"]`), "drop").click();
  await until(() => !$(`#here > an-order-line[key="14"]`), "taken off");

  // by when, at what freight: as dollars, kept as cents; Escape leaves a field as it was
  const freight = field(order, "freight");
  change(freight, "12.5");
  await until(() => order.getAttribute("data-freight") === "1250", "freight");
  expect(freight.value).toBe("12.50");
  change(freight, "a lot");
  expect(freight.value).toBe("12.50");
  type(freight, "99", "Escape");
  expect(freight.value).toBe("12.50");
  type(freight, "12.50", "Enter");
  type(freight, "12.50", "Enter", true);
  const wanted = field(order, "required");
  change(wanted, "2027-01-31");
  await until(() => order.getAttribute("data-required") === "2027-01-31", "wanted by");
  change(wanted, "soon");
  change(wanted, "");
  await until(() => !order.hasAttribute("data-required"), "wanted whenever");

  // asked before it ships: not until someone ships it
  const ship = part<HTMLDialogElement>(order, "ask");
  part(order, "ship").click();
  expect(part(order, "asks").textContent).toBe("Ship order 11078? It can't be changed after.");
  ship.close("sure");
  await until(() => said() === "say who ships it first", "refused");
  const by = order.shadowRoot!.querySelector("select")!;
  expect([...by.options].map((o) => o.textContent)).toContain("Federal Shipping");
  change(by, "3");
  await until(() => order.getAttribute("data-shipper") === "Federal Shipping", "who ships it");
  change(by, "");
  await until(() => !order.hasAttribute("data-ship_via"), "nobody yet");
  change(by, "3");
  await until(() => order.getAttribute("data-ship_via") === "3", "who ships it");
  part(order, "ship").click();
  ship.close("");
  part(order, "ship").click();
  ship.close("sure");
  await until(() => order.hasAttribute("data-shipped"), "shipped");
  // shipped, it is only read
  expect([part(order, "ship").hidden, freight.readOnly, by.disabled, qty.readOnly]).toEqual([true, true, true, true]);
  expect(part(order, "state").textContent).toStartWith("Shipped ");
});

test("customers: added by a code; one opened, kept, and their own link copied", async () => {
  await go("#/customers", "a-customer");
  const alfki = list().firstElementChild!;
  expect([
    part(alfki, "words").textContent,
    part(alfki, "whose").textContent,
    part(alfki, "state").textContent,
  ]).toEqual(["Alfreds Futterkiste", "Maria Anders · Berlin, Germany", "ALFKI"]);
  submit("add-customer", { code: "blues", name: "Blueshed", country: "" });
  await until(() => $(`#list > a-customer[key="BLUES"]`), "added");
  expect(part($(`#list > a-customer[key="BLUES"]`), "whose").textContent).toBe("");
  submit("add-customer", { code: "BRIST", name: "Bristol", country: "UK" });
  await until(() => $(`#list > a-customer[key="BRIST"]`), "added");

  await go("#/customer/VINET", "the-customer");
  const vinet = $("#here > the-customer");
  expect([part(vinet, "title").textContent, part(vinet, "copy").hidden, field(vinet, "name").readOnly]).toEqual([
    "Vins et alcools Chevalier",
    false,
    false,
  ]);
  expect(here().querySelectorAll("an-order").length).toBe(6);
  change(field(vinet, "contact"), "Paul");
  await until(() => vinet.getAttribute("data-contact") === "Paul", "contact");
  change(field(vinet, "contact"), "");
  await until(() => !vinet.hasAttribute("data-contact"), "nobody to ask for");
  const copied: string[] = [];
  const clipboard = spyOn(navigator.clipboard, "writeText").mockImplementation(async (t) => void copied.push(t));
  part(vinet, "copy").click();
  await until(() => $("#said").textContent === "Vins et alcools Chevalier’s link is copied", "copied");
  expect(copied[0]).toStartWith(`http://localhost:${server.port}/customer?link=`);
  clipboard.mockRestore();
});

test("products: in their categories; one added, priced, stocked and discontinued by the VP", async () => {
  await go("#/products", "a-category");
  const drinks = list().firstElementChild!;
  expect([part(drinks, "title").textContent, part(drinks, "add").hidden]).toEqual(["Beverages", false]);
  const chai = drinks.querySelector("a-product")!;
  expect([part(chai, "words").textContent, part(chai, "figure").textContent, part(chai, "state").textContent]).toEqual([
    "Chai",
    "$18.00",
    "discontinued",
  ]);
  expect(part(drinks.querySelectorAll("a-product")[3], "state").textContent).toBe("111 in stock");
  const add = part<HTMLInputElement>(drinks, "add");
  type(add, "Tea", "a");
  type(add, "Tea", "Enter", true);
  type(add, " ", "Enter");
  type(add, "Tea", "Enter");
  await until(
    () => [...drinks.querySelectorAll("a-product")].some((p) => p.getAttribute("data-name") === "Tea"),
    "added",
  );

  await go("#/product/11", "the-product");
  const queso = $("#here > the-product");
  expect([part(queso, "category").textContent, part(queso, "supplier").textContent]).toEqual([
    "Dairy Products",
    "Cooperativa de Quesos 'Las Cabras'",
  ]);
  expect(part<HTMLAnchorElement>(queso, "supplier").getAttribute("href")).toBe("#/supplier/5");
  change(field(queso, "price"), "22.50");
  await until(() => queso.getAttribute("data-price") === "2250", "priced");
  change(field(queso, "stock"), "30");
  await until(() => queso.getAttribute("data-stock") === "30", "stocked");
  change(field(queso, "stock"), "some");
  expect(field(queso, "stock").value).toBe("30");
  const gone = part<HTMLInputElement>(queso, "check");
  gone.checked = true;
  gone.dispatchEvent(new Event("change"));
  await until(() => queso.getAttribute("data-discontinued") === "1", "discontinued");
  gone.checked = false;
  gone.dispatchEvent(new Event("change"));
  await until(() => queso.getAttribute("data-discontinued") === "0", "sold again");

  // the one added has no supplier yet
  const tea = db.query<{ id: number }, []>(`select id from product where name = 'Tea'`).get()!.id;
  await go(`#/product/${tea}`, "the-product");
  const it = $("#here > the-product");
  expect([part(it, "supplier").textContent, part<HTMLAnchorElement>(it, "supplier").hasAttribute("href")]).toEqual([
    "nobody yet",
    false,
  ]);
  // and is given one where it stands, from those the doc says (todo 69); and none again
  const choose = it.shadowRoot!.querySelector("select")!;
  expect([choose.closest("label")!.hidden, choose.value, choose.options[0]!.text]).toEqual([false, "", "Nobody yet"]);
  choose.value = "5";
  choose.dispatchEvent(new Event("change"));
  await until(() => it.getAttribute("data-supplier") === "5", "a supplier");
  expect(part<HTMLAnchorElement>(it, "supplier").getAttribute("href")).toBe("#/supplier/5");
  choose.value = "";
  choose.dispatchEvent(new Event("change"));
  await until(() => !it.hasAttribute("data-supplier"), "nobody again");
});

test("suppliers: one added; one kept, and what they supply", async () => {
  await go("#/suppliers", "a-supplier");
  expect(part(list().firstElementChild, "state").textContent).toBe("2 products");
  expect(part($(`#list > a-supplier[key="13"]`), "state").textContent).toBe("1 product");
  expect(getComputedStyle($("#add-supplier")).display).not.toBe("none");
  submit("add-supplier", { name: "Bristol Teas", country: "" });
  await until(() => [...list().children].some((s) => s.getAttribute("data-name") === "Bristol Teas"), "added");
  submit("add-supplier", { name: "Bath Teas", country: "UK" });
  await until(() => [...list().children].some((s) => s.getAttribute("data-name") === "Bath Teas"), "added");

  await go("#/supplier/5", "the-supplier");
  const cabras = $("#here > the-supplier");
  expect(here().querySelectorAll("a-product").length).toBe(2);
  change(field(cabras, "phone"), "(98) 598 76 55");
  await until(() => cabras.getAttribute("data-phone") === "(98) 598 76 55", "kept");
});

test("an employee: who reports to whom, the VP's to say; invited from their own page", async () => {
  await go("#/employee/2", "the-employee");
  // an employee has no list: their page has the place to itself, and no way back is named
  expect([list().hasAttribute("doc"), $(".back").hasAttribute("href")]).toEqual([false, false]);
  expect($("nav a[aria-current]").textContent).toBe("My page");
  const fuller = $("#here > the-employee");
  expect([part(fuller, "invite").hidden, part(fuller, "boss").textContent, part(fuller, "choice").hidden]).toEqual([
    true,
    "nobody",
    true,
  ]);
  expect(here().querySelectorAll("a-report").length).toBe(5);

  await go("#/employee/6", "the-employee");
  const suyama = $("#here > the-employee");
  expect(part(suyama, "whose").textContent).toBe("London, UK · (71) 555-7773 ext. 428 · hired 1993-10-17");
  const boss = part<HTMLSelectElement>(suyama, "choice");
  expect([boss.hidden, boss.value, boss.options.length]).toEqual([false, "5", 8]);
  change(boss, "2");
  await until(() => suyama.getAttribute("data-reports_to") === "2", "reports to the VP");
  change(boss, "5");
  await until(() => suyama.getAttribute("data-reports_to") === "5", "reports to Buchanan again");
  // invited from here, and then a member
  part(suyama, "invite").click();
  await until(() => suyama.getAttribute("data-member") === "1", "a member");
  expect(part(suyama, "invite").hidden).toBe(true);
  expect(db.query(`select name from member where id = 2`).get()).toEqual({ name: "Michael Suyama" });
  await go("#/employee/5", "the-employee");
  const report = $("#here > a-report");
  expect([part(report, "words").textContent, part<HTMLAnchorElement>(report, "open").getAttribute("href")]).toEqual([
    "Michael Suyama",
    "#/employee/6",
  ]);
  expect(part<HTMLAnchorElement>($("#here > the-employee"), "boss").getAttribute("href")).toBe("#/employee/2");
});

test("sales: what each sold by month, read", async () => {
  await go("#/sales", "a-sum");
  const sum = $(`#list > a-sum[key="2/1998-05"]`);
  expect([part(sum, "state").textContent, part(sum, "words").textContent, part(sum, "whose").textContent]).toEqual([
    "1998-05",
    "Andrew Fuller",
    "2 orders",
  ]);
  expect(part<HTMLAnchorElement>(sum, "open").getAttribute("href")).toBe("#/employee/2");
  expect([...list().querySelectorAll("a-sum")].some((s) => part(s, "whose").textContent === "1 order")).toBe(true);
});

test("who's in is the avatar's; the page's own place is where the address names none", async () => {
  expect($("the-members > catboat-doc").querySelectorAll("a-member").length).toBe(2);
  expect($(`nav a[href="#/members"]`)).toBeNull();
  location.hash = "#/";
  await until(() => list().getAttribute("doc") === "orders" && !here().hasAttribute("doc"), "home");
  location.hash = "";
  await until(() => document.body.dataset.route === "orders", "home again");
});
