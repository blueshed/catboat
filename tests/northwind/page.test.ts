// Northwind's staff page in happy-dom against the real server, as the VP: each route opens its doc in the
// one place, each thing is drawn and written where it stands, and a list is looked at as another of us, by the words
// looked for, and by how its orders stand.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";

import { northwind } from "../../examples/northwind/server.ts";
import { browser, drawn, enter, leave, part, type, until } from "../dom.ts";

const { db, server } = northwind(":memory:", 0, "foo");
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const here = () => $("#here");
const list = () => $("#list");
const said = () => $("#no").textContent;
const submit = (form: string, fields: Record<string, string>) => {
  for (const [name, value] of Object.entries(fields)) $<HTMLInputElement>(`${form} [name="${name}"]`).value = value;
  $(form).dispatchEvent(new Event("submit", { cancelable: true }));
};
/** The dialog that adds one, opened as someone does: by what the bar says is new. */
const adding = (what: string) => {
  expect($("#new").textContent.trim()).toBe(`+ New ${what}`);
  $("#new").click();
  const dialog = $<HTMLDialogElement>(`#new-${what}`);
  expect(dialog.open).toBe(true);
  return dialog;
};
const why = (dialog: Element) => dialog.querySelector("[role=alert]")!.textContent;
/** The rows of the list that are shown. */
const shown = (kind: string) => [...document.querySelectorAll<HTMLElement>(`#list ${kind}:not([hidden])`)];
const search = (words: string) => {
  $<HTMLInputElement>("#q").value = words;
  $("#q").dispatchEvent(new Event("input"));
};
const press = (words: string) => $(`#stands [data-stands="${words}"]`).click();
const as = (id: number) => part($(`#team > an-employee[key="${id}"]`), "look").click();
/** How many orders the store holds that are so. */
const orders = (so: string, ...given: string[]) =>
  db.query<{ n: number }, string[]>(`select count(*) n from orders where ${so}`).get(...given)!.n;
// what the elements are drawn by, there once the page is: an element's script needs one
let { day, stands, stocked, today } = {} as typeof import("../../examples/northwind/components/fields.ts");
let { marks, months } = {} as typeof import("../../examples/northwind/components/the-sales.ts");
/** A day so many from today. */
const away = (days: number) => new Date(Date.parse(today()) + days * 86_400_000).toISOString().slice(0, 10);
/** Go to a route, and wait for its doc to be there: a list's, or one thing's, by that thing (the last one's
 * is gone). */
async function go(route: string, first: string) {
  location.hash = route;
  const [, name, key] = route.split("/");
  await until(
    () => document.body.dataset.route === name && $(`:is(#list, #here) > ${first}${key ? `[key="${key}"]` : ""}`),
    route,
  );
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
  // happy-dom has no popovers: whose to look as is chosen in one, and it is hidden then
  $("#us").hidePopover = () => {};
  await import("../../examples/northwind/page.ts");
  ({ day, stands, stocked, today } = await import("../../examples/northwind/components/fields.ts"));
  ({ marks, months } = await import("../../examples/northwind/components/the-sales.ts"));
  await until(() => $("the-members a-member"), "who's in");
  await until(() => list().children.length === 830, "the orders");
  await until(() => $("#team").children.length === 9, "the nine of us");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
});

test("how an order stands, and how much of a product there is, are said in words", () => {
  expect(stands(away(-1), away(-9))).toEqual(["done", `Shipped ${day(away(-1))}`]);
  expect(stands(null, null)).toEqual(["waits", "To ship"]);
  expect(stands(null, today())).toEqual(["waits", `Ship by ${day(today())}`]);
  expect(stands(null, away(-1))).toEqual(["late", "A day late"]);
  expect(stands(null, away(-7))).toEqual(["late", "7 days late"]);
  expect([day(null), day("1993-10-17")]).toEqual(["", "17 Oct 1993"]);
  expect(day(today())).toMatch(/^\d{1,2} [A-Z][a-z]{2,3}$/);
  expect([stocked(0, 5, false), stocked(5, 5, false), stocked(6, 5, false), stocked(0, 5, true)]).toEqual([
    ["late", "Out of stock"],
    ["waits", "Low, 5 left"],
    ["done", "6 in stock"],
    ["done", "No longer sold"],
  ]);
});

test("orders: newest first, each as it stands; Me is the employee I am", () => {
  const first = list().firstElementChild!;
  const newest = db
    .query<{ ordered: string; required: string }, []>("select ordered, required from orders where id = 11077")
    .get()!;
  expect(["words", "number", "who", "when", "figure", "state"].map((p) => part(first, p).textContent)).toEqual([
    "Rattlesnake Canyon Grocery",
    "#11077",
    "Nancy Davolio",
    day(newest.ordered),
    "$1,255.72",
    stands(null, newest.required)[1],
  ]);
  expect(part(list().lastElementChild, "state").textContent).toStartWith("Shipped ");
  expect(part<HTMLAnchorElement>(first, "open").getAttribute("href")).toBe("#/order/11077");
  expect($<HTMLAnchorElement>("#me").getAttribute("href")).toBe("#/employee/2");
  expect($("nav a[aria-current]").textContent).toBe("Orders");
  expect([$("#seen").textContent, $("#rule").textContent, $("#as").hidden]).toEqual([
    "Orders you see",
    "830 orders: your own 96, and those of the 8 people below you.",
    true,
  ]);
});

test("the orders that wait to ship, and the late ones among them, are counted, and shown alone", () => {
  const waits = orders("shipped is null");
  const late = orders("shipped is null and required < ?", today());
  expect([waits, late > 0]).toEqual([21, true]);
  const says = (which: string) => $(`#stands [data-stands="${which}"] b`).textContent;
  expect([says("waits"), says("late")]).toEqual([String(waits), String(late)]);
  expect($(`#stands [data-stands="late"]`).hasAttribute("data-any")).toBe(true);
  press("waits");
  expect(shown("an-order").length).toBe(waits);
  press("late");
  expect(shown("an-order").length).toBe(late);
  expect(shown("an-order").every((o) => part(o, "late")?.textContent.endsWith(" late"))).toBe(true);
  expect($(`#stands [data-stands="late"]`).getAttribute("aria-pressed")).toBe("true");
  // beside the buttons, nothing is pressed
  $("#stands").click();
  expect(shown("an-order").length).toBe(late);
  press("");
  expect(shown("an-order").length).toBe(830);
});

test("a list is searched by any of its words, small or without their accents", () => {
  search("bolido");
  expect(shown("an-order").map((o) => o.dataset.company)).toEqual(Array(3).fill("Bólido Comidas preparadas"));
  search(" SUYAMA ");
  expect(shown("an-order").length).toBe(67);
  search("11074");
  expect(shown("an-order").map((o) => o.getAttribute("key"))).toEqual(["11074"]);
  expect($("#none").hidden).toBe(true);
  search("zzz");
  expect([shown("an-order").length, $("#none").hidden]).toEqual([0, false]);
  search("");
  expect([shown("an-order").length, $("#none").hidden]).toEqual([830, true]);
});

test("looked at as another of us: only what they see, said, with the way back", async () => {
  // everyone below me, each beneath whom they report to
  expect(
    [...$("#team").children].map((e) => [
      (e as HTMLElement).dataset.deep,
      part(e, "words").textContent,
      part(e, "figure").textContent,
    ]),
  ).toEqual([
    ["0", "Andrew Fuller", "830 orders"],
    ["1", "Nancy Davolio", "123 orders"],
    ["1", "Janet Leverling", "127 orders"],
    ["1", "Margaret Peacock", "156 orders"],
    ["1", "Steven Buchanan", "224 orders"],
    ["2", "Michael Suyama", "67 orders"],
    ["2", "Robert King", "72 orders"],
    ["2", "Anne Dodsworth", "43 orders"],
    ["1", "Laura Callahan", "104 orders"],
  ]);
  as(5);
  expect([shown("an-order").length, $("#seen").textContent, $("#rule").textContent]).toEqual([
    224,
    "Orders Steven sees",
    "224 orders: their own 42, and those of the 3 people below them.",
  ]);
  expect([$("#as").hidden, $("#as > span").textContent, document.body.hasAttribute("data-as")]).toEqual([
    false,
    "What Steven sees",
    true,
  ]);
  await drawn();
  expect(part($(`#team > [key="5"]`), "look").getAttribute("aria-pressed")).toBe("true");
  as(1);
  expect([shown("an-order").length, $("#rule").textContent]).toEqual([123, "Only their own 123 orders."]);
  // an order they see stays open beside; one they don't is closed
  await go("#/order/11077", "the-order");
  as(1);
  expect(location.hash).toBe("#/order/11077");
  as(6);
  await until(() => location.hash === "#/orders" && !here().hasAttribute("doc"), "closed");
  $("#as > button").click();
  expect([shown("an-order").length, $("#seen").textContent, $("#as").hidden]).toEqual([830, "Orders you see", true]);
});

test("an order is taken for a customer chosen by name; it goes to the top, and is opened", async () => {
  let dialog = adding("order");
  await until(() => $("#customers").children.length === 91, "the customers to choose from");
  // nothing is sent while a field it needs is empty
  submit("#new-order form", { customer: "" });
  submit("#new-order form", { customer: "Nobody we know" });
  await until(() => why(dialog) === "no such customer", "refused, where it was asked for");
  expect($("#no").textContent).toBe("");
  expect(dialog.open).toBe(true);
  dialog.querySelector<HTMLElement>("form[method=dialog] button")!.click();
  expect([dialog.open, why(dialog), dialog.querySelector("input")!.value]).toEqual([false, "", ""]);

  dialog = adding("order");
  submit("#new-order form", { customer: "Vins et alcools Chevalier" });
  await until(() => $(`#here > the-order[key="11078"]`), "taken, and open");
  expect([dialog.open, location.hash, list().firstElementChild!.getAttribute("key")]).toEqual([
    false,
    "#/order/11078",
    "11078",
  ]);
  // by their code, as well; and from a customer's own page it is for them
  await go("#/customers", "a-customer");
  await go("#/customer/ALFKI", "the-customer");
  dialog = adding("order");
  expect(dialog.querySelector("input")!.value).toBe("Alfreds Futterkiste");
  submit("#new-order form", { customer: "alfki" });
  await until(() => $(`#here > the-order[key="11079"]`), "taken from there");
  expect(list().getAttribute("doc")).toBe("orders");
  expect(part(list().children[1], "whose").textContent).toStartWith("#11078Andrew Fuller");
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
  await until(() => $("#products").children.length === sold, "the products to choose from");

  submit("#add-line", { product: "Moonshine", qty: "" });
  await until(() => said() === "Moonshine isn't one of our products", "refused");
  submit("#add-line", { product: "Chai", qty: "" });
  await until(() => said() === "a discontinued product can't be ordered", "refused");
  submit("#add-line", { product: "Queso Cabrales", qty: "" });
  submit("#add-line", { product: "Tofu", qty: "3" });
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
  expect([freight.value, part(order, "carriage").textContent]).toEqual(["12.50", "$12.50"]);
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
  await until(() => part(order, "state").textContent === "To ship", "whenever");

  // asked before it ships: not until someone ships it
  const ship = part<HTMLDialogElement>(order, "ask");
  part(order, "ship").click();
  expect(part(order, "asks").textContent).toBe("Ship order 11078? It can't be changed after.");
  ship.close("sure");
  await until(() => said() === "say who ships it first", "refused");
  const by = order.shadowRoot!.querySelector("select")!;
  expect([...by.options].map((o) => o.textContent)).toContain("Federal Shipping");
  // what was just chosen is still shown while someone is in the box
  by.focus();
  change(by, "3");
  await until(() => order.getAttribute("data-shipper") === "Federal Shipping", "who ships it");
  await drawn();
  expect(by.value).toBe("3");
  by.blur();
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
  const dialog = adding("customer");
  submit("#new-customer form", { code: "vinet", name: "Again", country: "" });
  await until(() => why(dialog) === "a customer with that code is already here", "refused");
  submit("#new-customer form", { code: "blues", name: "Blueshed", country: "" });
  await until(() => $(`#here > the-customer[key="BLUES"]`), "added, and open");
  expect(part($(`#list > a-customer[key="BLUES"]`), "whose").textContent).toBe("");
  // another of the same name is told from it by their code
  await go("#/customers", "a-customer");
  adding("customer");
  submit("#new-customer form", { code: "BLUET", name: "Blueshed", country: "UK" });
  await until(() => $(`#here > the-customer[key="BLUET"]`), "added");
  $("#new").click();
  await until(() => $("#customers").children.length === 93, "to choose from");
  expect(
    [...$("#customers").children].map((o) => (o as HTMLOptionElement).value).filter((v) => v.startsWith("Blue")),
  ).toEqual(["Blueshed", "Blueshed, BLUET"]);
  $<HTMLDialogElement>("#new-order").close();

  await go("#/customer/VINET", "the-customer");
  const vinet = $("#here > the-customer");
  expect([part(vinet, "title").textContent, part(vinet, "copy").hidden, field(vinet, "name").readOnly]).toEqual([
    "Vins et alcools Chevalier",
    false,
    false,
  ]);
  expect(here().querySelectorAll("an-order").length).toBe(6);
  // their orders are those whoever is looked as sees: Suyama took one of them
  as(6);
  expect(here().querySelectorAll("an-order:not([hidden])").length).toBe(1);
  $("#as > button").click();
  expect(here().querySelectorAll("an-order:not([hidden])").length).toBe(6);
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
  expect([part(drinks, "title").textContent, $("#title").textContent]).toEqual(["Beverages", "Products"]);
  const chai = drinks.querySelector("a-product")!;
  expect([part(chai, "words").textContent, part(chai, "figure").textContent, part(chai, "state").textContent]).toEqual([
    "Chai",
    "$18.00",
    "No longer sold",
  ]);
  expect(part(drinks.querySelectorAll("a-product")[3], "state").textContent).toBe("111 in stock");
  // searched, a category with nothing that matches isn't there
  search("queso");
  expect([shown("a-product").length, shown("a-category").map((c) => c.dataset.name)]).toEqual([2, ["Dairy Products"]]);
  search("");
  expect(shown("a-category").length).toBe(8);
  adding("product");
  expect([...$("#categories").children].map((c) => c.textContent)[0]).toBe("Beverages");
  submit("#new-product form", { name: "Tea", category: "1" });
  await until(() => $("#here > the-product")?.getAttribute("data-name") === "Tea", "added, and open");
  expect([...drinks.querySelectorAll("a-product")].map((p) => p.getAttribute("data-name"))).toContain("Tea");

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
  await until(() => part(queso, "waits")?.textContent === "Low, 30 left", "low, at what it is reordered at");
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
  // and is given one where it stands, from those the doc says; and none again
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
  adding("supplier");
  submit("#new-supplier form", { name: "Bristol Teas", country: "" });
  await until(() => $("#here > the-supplier")?.getAttribute("data-name") === "Bristol Teas", "added, and open");
  await go("#/suppliers", "a-supplier");
  adding("supplier");
  submit("#new-supplier form", { name: "Bath Teas", country: "UK" });
  await until(() => $("#here > the-supplier")?.getAttribute("data-name") === "Bath Teas", "added");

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
  expect(part(suyama, "whose").textContent).toBe("London, UK · (71) 555-7773 ext. 428 · hired 17 Oct 1993");
  const boss = part<HTMLSelectElement>(suyama, "choice");
  expect([boss.hidden, boss.value, boss.options.length]).toEqual([false, "5", 8]);
  change(boss, "2");
  await until(() => suyama.getAttribute("data-reports_to") === "2", "reports to the VP");
  await drawn();
  expect(boss.value).toBe("2");
  change(boss, "5");
  await until(() => suyama.getAttribute("data-reports_to") === "5", "reports to Buchanan again");
  // the tree is told as it changes: King, with one below him
  await go("#/employee/9", "the-employee");
  change(part<HTMLSelectElement>($("#here > the-employee"), "choice"), "7");
  await until(() => $(`#team > [key="7"]`).dataset.orders === "115", "Dodsworth is King's");
  await go("#/orders", "an-order");
  as(7);
  expect($("#rule").textContent).toBe("115 orders: their own 72, and those of the 1 person below them.");
  $("#as > button").click();
  await go("#/employee/6", "the-employee");
  // invited from here, and then a member
  const again = $("#here > the-employee");
  part(again, "invite").click();
  await until(() => again.getAttribute("data-member") === "1", "a member");
  expect(part(again, "invite").hidden).toBe(true);
  expect(db.query(`select name from member where id = 2`).get()).toEqual({ name: "Michael Suyama" });
  await go("#/employee/5", "the-employee");
  const report = $("#here > a-report");
  expect([part(report, "words").textContent, part<HTMLAnchorElement>(report, "open").getAttribute("href")]).toEqual([
    "Michael Suyama",
    "#/employee/6",
  ]);
  expect(part<HTMLAnchorElement>($("#here > the-employee"), "boss").getAttribute("href")).toBe("#/employee/2");
});

test("sales: their months, none left out, and a scale of round numbers", () => {
  expect(months([])).toEqual([]);
  expect(months([{ month: "2026-02" }, { month: "2025-11" }])).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  // two years of them, and no more
  const long = months([{ month: "1998-05" }, { month: "2026-12" }]);
  expect([long.length, long[0], long.at(-1)]).toEqual([24, "2025-01", "2026-12"]);
  expect([marks(0), marks(142_000), marks(200_000), marks(1_000_000)]).toEqual([
    [5_000, 10_000],
    [50_000, 100_000, 150_000],
    [50_000, 100_000, 150_000, 200_000],
    [500_000, 1_000_000],
  ]);
});

test("sales, drawn: a column for each month, and who sold it, for one month or all of them", async () => {
  await go("#/sales", "a-sum");
  const all = db
    .query<{ n: number; total: number }, []>("select count(*) n, (select sum(subtotal) from a_line) total from orders")
    .get()!;
  const said = () => [...document.querySelectorAll(".tiles dd")].map((d) => d.textContent);
  const people = () => [...document.querySelectorAll(".people > a")].map((a) => a.querySelector("span")!.textContent);
  const dollars = (cents: number) => `$${Math.round(cents / 100).toLocaleString("en-US")}`;
  await until(() => said()[1] === String(all.n), "drawn");
  expect(said()).toEqual([dollars(all.total), String(all.n), dollars(all.total / all.n)]);
  expect([$("#seen").textContent, people().length, people()[0]]).toEqual(["Sales you see", 9, "Margaret Peacock"]);
  const columns = [...document.querySelectorAll<HTMLElement>(".months > button")];
  expect(columns.length).toBeGreaterThanOrEqual(23);
  expect($(".when").textContent).toBe(
    `${columns[0]!.getAttribute("aria-label")!.split(":")[0]} to ${columns.at(-1)!.getAttribute("aria-label")!.split(/[:,]/)[0]}`,
  );

  // a month pressed says who sold what in it; pressed again, all of them
  const third = columns[2]!;
  const month = third.dataset.month!;
  const its = db
    .query<{ n: number }, [string]>("select count(*) n from orders where ordered like ? || '%'")
    .get(month)!;
  third.click();
  expect([said()[1], third.getAttribute("aria-pressed"), $("the-sales").hasAttribute("narrowed")]).toEqual([
    String(its.n),
    "true",
    true,
  ]);
  expect([$(".press").textContent, people().length]).toEqual(["Press it again for every month.", 9]);
  expect(third.getAttribute("aria-label")).toContain(` from ${its.n} orders`);
  $(".months").click();
  third.click();
  expect([said()[1], $("the-sales").hasAttribute("narrowed")]).toEqual([String(all.n), false]);

  // as another sees them: the months are the same, and only theirs are in them
  as(6);
  expect([people(), said()[1], document.querySelectorAll(".months > button").length]).toEqual([
    ["Michael Suyama"],
    "67",
    columns.length,
  ]);
  $("#as > button").click();

  // the figures it is drawn from are beneath, for whoever asks
  const figures = $("#figures");
  figures.click();
  expect(figures.getAttribute("aria-expanded")).toBe("true");
  figures.click();
  expect(figures.getAttribute("aria-expanded")).toBe("false");
  const sum = list().querySelector<HTMLElement>("a-sum")!;
  expect(part(sum, "when").textContent).toMatch(/^[A-Z][a-z]{2,3} \d{4}$/);
  expect([part(sum, "words").textContent, part<HTMLAnchorElement>(sum, "open").getAttribute("href")]).toEqual([
    sum.dataset.name!,
    `#/employee/${sum.dataset.employee}`,
  ]);
  expect(new Set([...list().children].map((s) => part(s, "whose").textContent.replace(/\d+/, "")))).toEqual(
    new Set([" order", " orders"]),
  );
});

test("who's in is the avatar's; the page's own place is where the address names none", async () => {
  expect($("the-members > catboat-doc").querySelectorAll("a-member").length).toBe(2);
  expect($(`nav a[href="#/members"]`)).toBeNull();
  location.hash = "#/";
  await until(() => list().getAttribute("doc") === "orders" && !here().hasAttribute("doc"), "home");
  location.hash = "";
  await until(() => document.body.dataset.route === "orders", "home again");
});
