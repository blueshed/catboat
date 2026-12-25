// The café's staff page in happy-dom against the real server: front of house, kitchen, POS wiring,
// and all four confirmation dialogs (with Escape cancelling each).
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";

import { cafe } from "../../examples/cafe/server.ts";
import { browser, enter, leave, part, type, until } from "../dom.ts";

/** The row marked open: the rule `route()` writes for it. */
const marked = (row: Element) =>
  [...document.head.querySelectorAll("style")].some((s) =>
    s.textContent.includes(`${row.localName}[key="${row.getAttribute("key")}"]::part(open)`),
  );

const { db, server } = cafe(":memory:", 0, "foo");
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const all = (q: string) => [...document.querySelectorAll(q)];
const said = () => $("#no").textContent;
const submit = (id: string) => $(id).dispatchEvent(new Event("submit", { cancelable: true }));

beforeAll(async () => {
  // Give member 1 both roles so front of house and kitchen components run together in one DOM
  db.run(`update member set name = 'Ana', said = '{"front": 1, "kitchen": 1}' where id = 1`);
  enter(`http://localhost:${server.port}/`);
  const html = await Bun.file(new URL("../../examples/cafe/index.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("<script"));
  browser.link = "foo";
  await import("../../examples/cafe/page.ts");
  await until(() => $("#members > a-member"), "Ana");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
});

test("menu dishes: add, edit name, price, count, 86'd, and remove asks in <dialog> (Escape cancels)", async () => {
  $<HTMLInputElement>("#add-dish [name=name]").value = "Croissant";
  $<HTMLInputElement>("#add-dish [name=price]").value = "320";
  $<HTMLInputElement>("#add-dish [name=count]").value = "2";
  submit("#add-dish");
  await until(() => $("#menu > a-dish"), "Croissant on menu");
  const dish = $("#menu > a-dish");
  expect([part(dish, "words").textContent, part(dish, "price").textContent, part(dish, "left").textContent]).toEqual([
    "Croissant",
    "£3.20",
    "left",
  ]);
  // Clicking a dish with no order open does nothing
  part(dish, "words").click();

  // Edit dish name via pencil and price by clicking price
  part(dish, "rename").click();
  const dishName = part<HTMLInputElement>(dish, "name");
  type(dishName, "Butter Croissant");
  dishName.dispatchEvent(new Event("change"));
  dishName.dispatchEvent(new Event("blur"));
  await until(() => dish.getAttribute("data-name") === "Butter Croissant", "renamed dish");
  part(dish, "rename").click();
  type(dishName, "Croissant");
  dishName.dispatchEvent(new Event("change"));
  dishName.dispatchEvent(new Event("blur"));
  await until(() => dish.getAttribute("data-name") === "Croissant", "restored dish name");

  part(dish, "price").click();
  const pence = part<HTMLInputElement>(dish, "pence");
  expect(pence.hidden).toBe(false);
  pence.value = "350";
  pence.dispatchEvent(new Event("change"));
  pence.dispatchEvent(new Event("blur"));
  await until(() => part(dish, "price").textContent === "£3.50", "updated price");
  part(dish, "price").click();
  pence.value = "320";
  pence.dispatchEvent(new Event("change"));
  pence.dispatchEvent(new Event("blur"));
  await until(() => part(dish, "price").textContent === "£3.20", "restored price");

  // Edit count to 0 (shows 86'd), Escape reverts before change
  const count = part<HTMLInputElement>(dish, "count");
  type(count, "99", "Escape");
  expect(count.value).toBe("2");
  count.value = "0";
  count.dispatchEvent(new Event("change"));
  await until(() => dish.getAttribute("data-count") === "0", "86'd");
  expect(part(dish, "left").textContent).toBe("86’d");
  count.value = "4";
  count.dispatchEvent(new Event("change"));
  await until(() => dish.getAttribute("data-count") === "4", "count 4");

  // Add a second dish and test <dialog> removal (cancel with Escape, then confirm)
  $<HTMLInputElement>("#add-dish [name=name]").value = "Muffin";
  $<HTMLInputElement>("#add-dish [name=price]").value = "300";
  $<HTMLInputElement>("#add-dish [name=count]").value = "5";
  submit("#add-dish");
  await until(() => all("#menu > a-dish").length === 2, "Muffin");
  const muffin = all("#menu > a-dish")[1]!;
  part(muffin, "drop").click();
  const ask = part<HTMLDialogElement>(muffin, "ask");
  expect([ask.open, part(muffin, "asks").textContent]).toEqual([true, "Take Muffin off the menu?"]);
  ask.close(""); // Escape cancels
  expect(all("#menu > a-dish").length).toBe(2);
  part(muffin, "drop").click();
  ask.close("sure");
  await until(() => all("#menu > a-dish").length === 1, "Muffin removed");
});

test("orders, POS wiring, line +/-/void, kitchen fire/bump, run, take money, and void <dialog>", async () => {
  // Open an order and select it
  $<HTMLInputElement>("#open-order input").value = "Window";
  submit("#open-order");
  await until(() => $("#orders > an-order"), "Window order");
  const row = $("#orders > an-order");
  expect([part(row, "words").textContent, part(row, "stands").textContent, part(row, "total").textContent]).toEqual([
    "Window",
    "Open · 0 dishes",
    "£0.00",
  ]);
  location.hash = part<HTMLAnchorElement>(row, "open").hash;
  await until(() => $("#order > the-order"), "open order");
  expect([$("#order").getAttribute("doc"), marked(row)]).toEqual(["order/1", true]);

  // Clicking dish in menu adds a line to the open order (cross-doc POS wiring)
  part($("#menu > a-dish"), "words").click();
  await until(() => $("#order > an-order-line"), "Croissant line");
  const line = $("#order > an-order-line");
  expect([part(line, "words").textContent, part(line, "qty").textContent, part(line, "subtotal").textContent]).toEqual([
    "Croissant",
    "1",
    "£3.20",
  ]);
  await until(() => part(row, "stands").textContent === "Open · 1 dish", "the dish counted among the orders");
  // + increases qty, - decreases qty
  part(line, "more").click();
  await until(() => line.getAttribute("data-qty") === "2", "qty 2");
  part(line, "less").click();
  await until(() => line.getAttribute("data-qty") === "1", "qty 1");

  // Rename order inline (Escape reverts, Enter writes), copy customer link (success & failure)
  const theOrder = $("#order > the-order");
  const nameField = part<HTMLInputElement>(theOrder, "name");
  type(nameField, "Ignored", "Enter", true);
  type(nameField, "Ignored", "Escape");
  expect(nameField.value).toBe("Window");
  nameField.value = "Patio";
  nameField.dispatchEvent(new Event("change"));
  await until(() => theOrder.getAttribute("data-label") === "Patio", "renamed to Patio");

  const copied: string[] = [];
  const clipboard = spyOn(navigator.clipboard, "writeText").mockImplementation(async (t) => void copied.push(t));
  part(theOrder, "link").click();
  await until(() => $("#said").textContent === "Patio’s link is copied", "copied notice");
  expect(copied[0]).toContain("/order?link=");
  clipboard.mockImplementation(() => Promise.reject(new Error("denied")));
  part(theOrder, "link").click();
  await until(() => said() === "Patio’s link couldn’t be copied here", "copy refused");
  clipboard.mockRestore();

  // QR dialog renders a scannable SVG QR code for the customer's carried link
  part(theOrder, "qr").click();
  const qrDialog = part<HTMLDialogElement>(theOrder, "qr-dialog");
  expect(qrDialog.open).toBe(true);
  expect(part(theOrder, "qr-title").textContent).toBe("Patio — scan to follow live");
  expect(part(theOrder, "qr-code").innerHTML).toContain("<svg ");
  qrDialog.close("");

  // Ring in -> ticket appears in kitchen with its line ordered beneath it; fire -> bump -> run -> take money
  part(theOrder, "action").click();
  await until(() => $("#kitchen > a-ticket") && $("#kitchen > a-ticket-line"), "ticket in kitchen");
  const ticket = $("#kitchen > a-ticket");
  const tline = $("#kitchen > a-ticket-line");
  expect([
    part(ticket, "words").textContent,
    part(ticket, "status").textContent,
    part(ticket, "action").textContent,
    part(tline, "qty").textContent,
    part(tline, "words").textContent,
    [...$("#kitchen").children].indexOf(ticket) < [...$("#kitchen").children].indexOf(tline),
  ]).toEqual(["#1 · Patio", "Waiting", "Fire", "1×", "Croissant", true]);
  part(ticket, "action").click();
  await until(() => ticket.getAttribute("data-status") === "fired", "fired");
  expect(part(ticket, "action").textContent).toBe("Bump");
  part(ticket, "action").click();
  await until(() => ticket.getAttribute("data-status") === "up", "up");
  expect(part(ticket, "action").hidden).toBe(true);

  await until(() => part(theOrder, "action").textContent === "Run", "Run button");
  part(theOrder, "action").click();
  await until(() => part(theOrder, "action").textContent === "Take money", "Take money button");
  part(theOrder, "action").click();
  await until(() => theOrder.getAttribute("data-status") === "paid", "paid");
  expect(all("#orders > an-order").length).toBe(0);

  // Voiding an order asks in <dialog> (Escape cancels, repeat key ignored, sure voids); "-" on qty 1 voids line
  $<HTMLInputElement>("#open-order input").value = "";
  submit("#open-order");
  await until(() => $("#orders > an-order"), "Order #2");
  location.hash = part<HTMLAnchorElement>($("#orders > an-order"), "open").hash;
  await until(() => $("#order > the-order")?.getAttribute("key") === "2", "Order #2 open");
  part($("#menu > a-dish"), "words").click();
  await until(() => $("#order > an-order-line"), "line on #2");
  part($("#order > an-order-line"), "less").click();
  await until(() => !$("#order > an-order-line"), "line voided by minus");

  const order2 = $("#order > the-order");
  part(order2, "void").click();
  const askVoid = part<HTMLDialogElement>(order2, "ask");
  expect([askVoid.open, part(order2, "asks").textContent]).toEqual([true, "Void order #2?"]);
  const held = new KeyboardEvent("keydown", { key: "Enter", repeat: true, cancelable: true });
  askVoid.dispatchEvent(held);
  expect(held.defaultPrevented).toBe(true);
  askVoid.close(""); // Escape cancels
  expect(order2.getAttribute("data-status")).toBe("open");
  part(order2, "void").click();
  askVoid.close("sure");
  await until(() => order2.getAttribute("data-status") === "void", "Order #2 voided");
  // Leaving the hash hides the order pane
  location.hash = "";
  await until(() => !$("#order").hasAttribute("doc"), "order pane closed");
});

test("staff and agent links: invite, rename, replace link, and remove both ask in <dialog>", async () => {
  const ana = $("#members > a-member");
  expect(part(ana, "role").textContent).toBe("front, kitchen");
  // Rename self via pencil
  part(ana, "rename").click();
  const field = part<HTMLInputElement>(ana, "name");
  type(field, "Ana M");
  field.dispatchEvent(new Event("change"));
  field.dispatchEvent(new Event("blur"));
  await until(() => ana.getAttribute("data-name") === "Ana M", "renamed self");

  // Invite Ben (kitchen only)
  $<HTMLInputElement>("#invite [name=name]").value = "Ben";
  $<HTMLInputElement>("#invite [name=front]").checked = false;
  $<HTMLInputElement>("#invite [name=kitchen]").checked = true;
  submit("#invite");
  await until(() => all("#members > a-member").length === 2, "Ben invited");
  const ben = all("#members > a-member")[1]!;
  expect(part(ben, "role").textContent).toBe("kitchen");
  // Copy and replace Ben's link
  const clipboard = spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  part(ben, "words").click();
  await until(() => $("#said").textContent === "Ben’s link is copied", "Ben link copied");
  const wasPath = ben.getAttribute("data-path");
  part(ben, "replace").click();
  await until(() => ben.getAttribute("data-path") !== wasPath, "Ben link replaced");
  // Remove Ben asks in <dialog> (Escape cancels, sure removes)
  part(ben, "drop").click();
  const askBen = part<HTMLDialogElement>(ben, "ask");
  expect(askBen.open).toBe(true);
  askBen.close("");
  expect(all("#members > a-member").length).toBe(2);
  part(ben, "drop").click();
  askBen.close("sure");
  await until(() => all("#members > a-member").length === 1, "Ben removed");

  // Agent link: add, copy, replace, delete asks in <dialog>
  const agent = part<HTMLInputElement>($("the-members"), "agent-link");
  type(agent, "Ignored", "Enter", true);
  type(agent, "pos-agent");
  await until(() => $("#members > a-link"), "agent link");
  const alink = $("#members > a-link");
  part(alink, "words").click();
  await until(() => $("#said").textContent === "pos-agent’s link is copied", "agent link copied");
  clipboard.mockRestore();
  const oldKey = alink.getAttribute("key");
  const oldPath = alink.getAttribute("data-path");
  part(alink, "replace").click();
  await until(() => alink.getAttribute("data-path") !== oldPath, "agent link replaced");
  expect(alink.getAttribute("key")).toBe(oldKey);
  const freshLink = $("#members > a-link");
  part(freshLink, "drop").click();
  const askLink = part<HTMLDialogElement>(freshLink, "ask");
  expect(askLink.open).toBe(true);
  askLink.close("");
  expect($("#members > a-link")).toBe(freshLink);
  part(freshLink, "drop").click();
  askLink.close("sure");
  await until(() => !$("#members > a-link"), "agent link deleted");
});
