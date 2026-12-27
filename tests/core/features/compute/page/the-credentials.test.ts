// The member's credentials as one element (`catboat/the-credentials`), opened over a page against the real server:
// one given in a dialog and listed without its value, a refusal said in the dialog, one tried as it is given (and so
// kept) and beside it once kept, and one forgotten in another, each through the `credentials` doc. A try reaches
// nothing here: each is refused before it would.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";

import { app, database } from "catboat/app";

import { browser, enter, leave, sockets, until } from "../../../../dom.ts";

const db = database(":memory:");
const { s } = app(db, "", { root: "alice", compute: true });
const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
const KEY = "test-not-a-real-key";

type Shown = HTMLElement & { show(): void };
let el: Shown;
const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  el.shadowRoot!.querySelector<T>(id === "panel" ? `[part~="panel"]` : `#${id}`)!;
const open = (id: string) => $<HTMLDialogElement>(id).open;
const listed = () => [...el.shadowRoot!.querySelectorAll("#kept li > span:first-child")].map((s) => s.textContent);
const button = (label: string) => el.shadowRoot!.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
/** Fill the dialog's fields as a person does, then Save. */
function give(fields: Record<string, string>) {
  $("add").click();
  for (const [id, value] of Object.entries(fields)) {
    $<HTMLInputElement>(id).value = value;
    $(id).dispatchEvent(new Event(id === "where" ? "change" : "input", { bubbles: true }));
  }
  $<HTMLFormElement>("give").requestSubmit();
}

beforeAll(async () => {
  browser.link = "alice";
  enter(`http://localhost:${server.port}/`);
  await import("catboat/the-credentials");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
});

test("opened, it lists none; one given is listed by its name, host and where it goes, never its value", async () => {
  document.body.innerHTML = `<catboat-doc doc="members"></catboat-doc><the-credentials></the-credentials>`;
  el = document.querySelector<Shown>("the-credentials")!;
  const faults = spyOn(console, "error").mockImplementation(() => {});
  el.show();
  await until(() => !$("none").hidden, "none yet");
  expect(faults.mock.calls).toEqual([]);
  faults.mockRestore();
  expect([open("panel"), $("why").textContent]).toEqual([true, ""]);
  give({ name: "finnhub", host: "Finnhub.io", where: "header", place: "X-Finnhub-Token", value: KEY });
  await until(() => listed().length === 1, "listed");
  expect(listed()).toEqual(["finnhub to finnhub.io, in the header X-Finnhub-Token"]);
  expect([open("giving"), $("none").hidden]).toEqual([false, true]);
  give({ name: "alpha", host: "alphavantage.co", where: "query", place: "apikey", value: KEY });
  await until(() => listed().length === 2, "both listed");
  expect(listed()[0]).toBe("alpha to alphavantage.co, as the parameter apikey");
  expect($<HTMLInputElement>("place").placeholder).toBe("apikey");
  $("where").dispatchEvent(new Event("change"));
  expect(el.shadowRoot!.innerHTML).not.toContain(KEY);
});

test("one said wrongly is refused in the dialog, which stays open; Cancel closes it", async () => {
  give({ name: "q", host: "https://q.example", where: "header", place: "X-Key", value: KEY });
  await until(() => $("giving-said").textContent, "why");
  expect([$("giving-said").textContent, $("giving-said").dataset.fails, open("giving")]).toEqual([
    "host is a host's name, as api.example.com",
    "1",
    true,
  ]);
  $("give-up").click();
  expect([open("giving"), listed().length]).toEqual([false, 2]);
});

test("one is tried as it is given: a field left empty is asked for and nothing sent; tried, it is kept, and how its address answered said", async () => {
  $("add").click();
  for (const [id, value] of Object.entries({ name: "q", host: "q.example", place: "X-Key", value: "" }))
    $<HTMLInputElement>(id).value = value;
  $("give-try").click();
  expect([$("giving-said").textContent, $<HTMLInputElement>("value").validity.valueMissing]).toEqual(["", true]);
  $<HTMLInputElement>("value").value = KEY;
  $<HTMLInputElement>("give-at").value = "http://q.example/ping";
  $("give-try").click();
  expect($("giving-said").textContent).toBe("Trying…");
  await until(() => $("giving-said").dataset.fails, "tried");
  expect($("giving-said").textContent).toBe("q goes only to https://q.example");
  // kept as it was tried: the dialog changes it from here, its value kept unless another is typed
  expect([
    listed().length,
    $("giving-title").textContent,
    $<HTMLInputElement>("name").readOnly,
    $<HTMLInputElement>("value").value,
  ]).toEqual([3, "Change q", true, ""]);
  $("give-up").click();
  button("Forget q").click();
  $<HTMLFormElement>("forget").requestSubmit();
  await until(() => listed().length === 2, "forgotten");
});

test("a kept one is tried beside it, at an address on its host, which is kept for the next try", async () => {
  $("kept").querySelector("b")!.click();
  expect(open("trying")).toBe(false);
  button("Try finnhub").click();
  expect([open("trying"), $("tried").textContent, $<HTMLInputElement>("try-at").value]).toEqual([
    true,
    "finnhub",
    "https://finnhub.io/",
  ]);
  $<HTMLInputElement>("try-at").value = "https://evil.example/quote";
  $<HTMLFormElement>("try").requestSubmit();
  await until(() => $("trying-said").dataset.fails, "tried");
  expect($("trying-said").textContent).toBe("finnhub goes only to https://finnhub.io");
  $<HTMLInputElement>("try-at").value = "https://finnhub.io/api/v1/quote?symbol=AAPL";
  $("try-done").click();
  expect(open("trying")).toBe(false);
  button("Try finnhub").click();
  expect([$<HTMLInputElement>("try-at").value, $("trying-said").textContent]).toEqual([
    "https://finnhub.io/api/v1/quote?symbol=AAPL",
    "",
  ]);
  $("try-done").click();
});

test("a kept one is changed in its dialog, filled in but its value, which left empty is kept; Add is empty again", async () => {
  document.body.innerHTML = `<catboat-doc doc="members"></catboat-doc><the-credentials></the-credentials>`;
  el = document.querySelector<Shown>("the-credentials")!;
  el.show();
  await until(() => !$("none").hidden || listed().length > 0, "met");
  give({ name: "edited", host: "edited.example", where: "header", place: "X-Key", value: KEY });
  await until(() => listed().includes("edited to edited.example, in the header X-Key"), "listed");
  button("Edit edited").click();
  const value = $<HTMLInputElement>("value");
  expect([
    open("giving"),
    $("giving-title").textContent,
    $<HTMLInputElement>("name").value,
    $<HTMLInputElement>("name").readOnly,
    $<HTMLInputElement>("host").value,
    $<HTMLSelectElement>("where").value,
    $<HTMLInputElement>("place").value,
    value.value,
    value.required,
    value.placeholder,
  ]).toEqual([
    true,
    "Change edited",
    "edited",
    true,
    "edited.example",
    "header",
    "X-Key",
    "",
    false,
    "kept: type a new one to replace it",
  ]);
  $<HTMLSelectElement>("where").value = "query";
  $<HTMLInputElement>("place").value = "key";
  $<HTMLFormElement>("give").requestSubmit();
  await until(() => listed().includes("edited to edited.example, as the parameter key"), "changed");
  expect(open("giving")).toBe(false);
  // another host asks for its value again, in the dialog, which stays open
  button("Edit edited").click();
  $<HTMLInputElement>("host").value = "elsewhere.example";
  $<HTMLFormElement>("give").requestSubmit();
  await until(() => $("giving-said").textContent, "refused");
  expect([$("giving-said").textContent, open("giving")]).toEqual([
    "edited's value was given for edited.example: give it again for elsewhere.example",
    true,
  ]);
  // Add is the empty dialog again, its name and value asked for
  $("give-up").click();
  $("add").click();
  expect([
    $("giving-title").textContent,
    $<HTMLInputElement>("name").value,
    $<HTMLInputElement>("name").readOnly,
    value.required,
    value.placeholder,
  ]).toEqual(["Add a credential", "", false, true, ""]);
  // and forgotten, as it came
  $("give-up").click();
  button("Forget edited").click();
  $<HTMLFormElement>("forget").requestSubmit();
  await until(() => !listed().some((said) => said?.startsWith("edited ")), "forgotten");
});

test("one the app needs is asked for filled in, its name kept, its value typed, and added as one is", async () => {
  (el as Shown & { give(asked: object): void }).give({ name: "needed", host: "needed.example", query: "key" });
  const value = $<HTMLInputElement>("value");
  expect([
    open("giving"),
    $("giving-title").textContent,
    $<HTMLInputElement>("name").readOnly,
    $<HTMLInputElement>("host").value,
    $<HTMLSelectElement>("where").value,
    $<HTMLInputElement>("place").value,
    value.required,
    el.shadowRoot!.activeElement,
  ]).toEqual([true, "Give needed", true, "needed.example", "query", "key", true, value]);
  value.value = KEY;
  $<HTMLFormElement>("give").requestSubmit();
  await until(() => listed().includes("needed to needed.example, as the parameter key"), "given");
  expect(open("giving")).toBe(false);
  button("Forget needed").click();
  $<HTMLFormElement>("forget").requestSubmit();
  await until(() => !listed().some((said) => said?.startsWith("needed ")), "forgotten");
});

test("one the app needs, of a name kept for another host, changes the one kept, its value asked again", async () => {
  give({ name: "moved", host: "old.example", where: "header", place: "X-Key", value: KEY });
  await until(() => listed().includes("moved to old.example, in the header X-Key"), "kept");
  (el as Shown & { give(asked: object): void }).give({ name: "moved", host: "new.example", query: "key" });
  expect([$("giving-title").textContent, $("giving-said").textContent, $<HTMLInputElement>("value").required]).toEqual([
    "Give moved",
    "You keep moved for old.example: saved, it goes to new.example as the app says.",
    true,
  ]);
  $<HTMLInputElement>("value").value = KEY;
  $<HTMLFormElement>("give").requestSubmit();
  await until(() => listed().includes("moved to new.example, as the parameter key"), "moved");
  expect([open("giving"), listed().filter((said) => said?.startsWith("moved ")).length]).toEqual([false, 1]);
  button("Forget moved").click();
  $<HTMLFormElement>("forget").requestSubmit();
  await until(() => !listed().some((said) => said?.startsWith("moved ")), "forgotten");
});

test("one the app needs to post with is ticked to, for the member to save; kept for the same host, its value is kept", async () => {
  give({ name: "claude", host: "api.example.com", where: "header", place: "x-api-key", value: KEY });
  await until(() => listed().includes("claude to api.example.com, in the header x-api-key"), "kept, and may not post");
  const asked = { name: "claude", host: "api.example.com", header: "x-api-key", posts: true };
  (el as Shown & { give(asked: object): void }).give(asked);
  expect([
    $<HTMLInputElement>("posts").checked,
    $<HTMLInputElement>("value").required,
    $("giving-said").textContent,
  ]).toEqual([true, false, "You keep claude for api.example.com: saved, it is as the app says, its value kept."]);
  $<HTMLFormElement>("give").requestSubmit();
  await until(() => listed().includes("claude to api.example.com, in the header x-api-key, and may post"), "may post");
  // and it is the member's to take back
  button("Edit claude").click();
  expect($<HTMLInputElement>("posts").checked).toBe(true);
  $<HTMLInputElement>("posts").checked = false;
  $<HTMLFormElement>("give").requestSubmit();
  await until(() => listed().includes("claude to api.example.com, in the header x-api-key"), "may not");
  button("Forget claude").click();
  $<HTMLFormElement>("forget").requestSubmit();
  await until(() => !listed().some((said) => said?.startsWith("claude ")), "forgotten");
});

test("asked before the member's credentials are in, it says what is kept once they are, and a save at once changes it", async () => {
  give({ name: "early", host: "old.example", where: "header", place: "X-Key", value: KEY });
  await until(() => listed().includes("early to old.example, in the header X-Key"), "kept");
  // a panel loaded as Needs asks, its credentials not yet opened
  const fresh = () => {
    const panel = document.createElement("the-credentials") as Shown & { give(asked: object): void };
    document.body.append(panel);
    panel.give({ name: "early", host: "new.example", query: "key" });
    return <T extends HTMLElement>(id: string) => panel.shadowRoot!.querySelector<T>(`#${id}`)!;
  };
  const one = fresh();
  expect(one("giving-said").textContent).toBe("");
  await until(() => one("giving-said").textContent, "said once they are in");
  expect(one("giving-said").textContent).toBe(
    "You keep early for old.example: saved, it goes to new.example as the app says.",
  );
  one<HTMLDialogElement>("giving").close();
  const two = fresh();
  two<HTMLInputElement>("value").value = KEY;
  two<HTMLFormElement>("give").requestSubmit();
  await until(() => listed().includes("early to new.example, as the parameter key"), "changed");
  expect([two<HTMLDialogElement>("giving").open, listed().filter((said) => said?.startsWith("early ")).length]).toEqual(
    [false, 1],
  );
  button("Forget early").click();
  $<HTMLFormElement>("forget").requestSubmit();
  await until(() => !listed().some((said) => said?.startsWith("early ")), "forgotten");
});

test("one is forgotten once the dialog asks, and kept if not; one asked as the socket goes is not sent, and says so", async () => {
  button("Forget alpha").click();
  expect([open("forgetting"), $("forgotten").textContent]).toEqual([true, "alpha"]);
  $("keep").click();
  expect([open("forgetting"), listed().length]).toEqual([false, 2]);
  button("Forget alpha").click();
  $<HTMLFormElement>("forget").requestSubmit();
  await until(() => listed().length === 1, "forgotten");
  expect([listed(), open("forgetting")]).toEqual([["finnhub to finnhub.io, in the header X-Finnhub-Token"], false]);
  button("Forget finnhub").click();
  sockets.at(-1)!.close();
  $<HTMLFormElement>("forget").requestSubmit();
  await until(() => $("why").textContent, "why");
  expect([$("why").textContent, open("forgetting")]).toEqual(["That wasn’t sent: try again in a moment.", false]);
  $("close").click();
});
