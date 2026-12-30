// One cell's card, placed by a page (`catboat/the-cell`), against the real server: the member's own, shown and turned
// over to change it, or added where it isn't there yet; another member's, as they share it, to read alone. And what the
// card and Compute (`catboat/the-cells`) say of a source: written by a field for each part of it, shown in words, run at
// once when asked; and of what others share, each after the member's own, with how a formula names it.
import { afterAll, beforeAll, expect, test } from "bun:test";

import { browser, enter, leave, until } from "../../dom.ts";
import { computing } from "../compute/computing.ts";

/** What the net was asked, and what it answers. */
const net = { asked: [] as string[], status: 200 };
const { db, s } = computing("", {
  root: "alice",
  compute: {
    net: {
      lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
      fetch: (url, init) => {
        net.asked.push(`${init.method ?? "GET"} ${url.pathname}`);
        return Promise.resolve(Response.json({ n: net.asked.length }, { status: net.status }));
      },
    },
  },
});
const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });

const write = (who: number, key: string | null, fields: object | null) =>
  s.write(who, { doc: "cells", kind: "a-cell", ...(key && { key }), fields });
const add = (who: number, name: string, fields: object) => write(who, null, { name, shared: [], ...fields });
const cell = async (name: string) =>
  ((await s.read(1, "cells")) as { key: string; fields: Record<string, any> }[]).find((c) => c.key === name)?.fields;
let el: HTMLElement;
const $ = <T extends HTMLElement = HTMLElement>(part: string) => el.shadowRoot!.querySelector<T>(part)!;
/** Put one element on the page. */
function place<T extends HTMLElement>(html: string) {
  document.body.innerHTML = `<catboat-doc doc="members"></catboat-doc>${html}`;
  return (el = document.body.lastElementChild as T);
}
/** A part of a source's back, by its field, given a value as a person gives it. */
function say(fields: Record<string, string>) {
  for (const [name, value] of Object.entries(fields)) {
    const field = $<HTMLInputElement>(`[data-field="${name}"]`);
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }
}
const asked = () =>
  [...el.shadowRoot!.querySelectorAll<HTMLElement>("edit-source [data-part]")]
    .filter((p) => !p.hidden)
    .map((p) => p.dataset.part);
const save = () => $<HTMLFormElement>("#edit").requestSubmit();
const turned = () => $("#edit").closest("li") !== null;

beforeAll(async () => {
  db.run(`insert into member (id, name, inviter) values (2, 'Ben', 1)`);
  browser.link = "alice";
  enter(`http://localhost:${server.port}/`);
  await import("catboat/the-cells");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
});

test("a cell that isn't there is said not to be, and added by its name; then it is its card, kept up, turned to change it", async () => {
  place(`<the-cell name="guests"></the-cell>`);
  // nothing is said to be missing until the doc has come
  expect($("#none").hidden).toBe(true);
  await until(() => !$("#none").hidden, "missing");
  expect($("#none").textContent.trim()).toBe("guests isn't there yet. Add it");
  $("#add").click();
  expect([
    turned(),
    $("#none").hidden,
    $<HTMLInputElement>("#name").value,
    $<HTMLInputElement>("#name").readOnly,
  ]).toEqual([true, true, "guests", true]);
  $('#as [data-as="number"]').click();
  $<HTMLInputElement>("#what").value = "3";
  save();
  await until(() => $("output")?.textContent === "3", "added");
  expect([turned(), $("header small").textContent]).toEqual([false, "number, shown as number"]);
  await add(1, "seats", { formula: "{~/guests} * 2" });
  await write(1, "guests", { json: "4" });
  await until(() => $("output").textContent === "4", "kept up");
  // the page names another
  el.setAttribute("name", "seats");
  await until(() => $("output")?.textContent === "8", "the other");
  expect(el.shadowRoot!.querySelectorAll("#cells li").length).toBe(1);
  // off the page, nothing more is drawn; put back, it is as it is now
  el.remove();
  await write(1, "guests", { json: "5" });
  document.body.append(el);
  await until(() => $("output")?.textContent === "10", "back");
});

test("another member's is what they share, to read alone; one they don't share is said so", async () => {
  await add(2, "wind", { json: "12", shared: ["*"] });
  await add(2, "own", { json: "1" });
  place(`<the-cell name="wind" of="2"></the-cell>`);
  await until(() => $("output")?.textContent === "12", "theirs");
  expect([$('[aria-label="Edit wind"]').hidden, $(".with").textContent]).toEqual([true, "a member's, shared with you"]);
  el.setAttribute("name", "own");
  await until(() => !$("#none").hidden, "not shared");
  expect([$("#none").textContent.trim().startsWith("own isn't shared with you."), $("#add").hidden]).toEqual([
    true,
    true,
  ]);
  // the member's own of that name, once it is theirs that is asked for
  el.removeAttribute("of");
  el.setAttribute("name", "guests");
  await until(() => $("output")?.textContent === "5", "her own");
});

test("Compute lists what others share after the member's own, each with whose it is and how a formula names it", async () => {
  await add(2, "sources/hour", { json: '{"kind":"cron","at":"0 9 * * 1","into":"~/hour"}', shared: [1] });
  place<HTMLElement & { show(): void }>("<the-cells></the-cells>").show();
  const cards = () =>
    [...el.shadowRoot!.querySelectorAll("#cells li")].map((li) =>
      [...li.querySelectorAll("b, code, output, .with")]
        .filter((c) => !(c as HTMLElement).hidden)
        .map((c) => c.textContent),
    );
  await until(() => cards().length === 4, "listed");
  expect(cards().slice(2)).toEqual([
    ["sources/hour", "{/2/sources/hour}", "sets the time at 0 9 * * 1, in UTC, into hour", "Ben's, shared with you"],
    ["wind", "{/2/wind}", "12", "Ben's, shared with you"],
  ]);
  // each is read, and written by no one but its member
  await expect(s.write(1, { doc: "cells/*", kind: "a-cell", key: "/2/wind", fields: { json: "1" } })).rejects.toThrow(
    "a cell is changed by its member, in their own cells",
  );
  await write(2, "wind", { shared: [] });
  await until(() => cards().length === 3, "taken back");
  await write(2, "sources/hour", null);
});

test("a source is written by a field for each part of its kind, and shown as what it does; each kind opens as it was", async () => {
  await until(() => el.shadowRoot!.querySelectorAll("#cells li").length === 2, "her own");
  $("#add").click();
  $('#as [data-as="source"]').click();
  expect([$("#ways").hidden, $("#name-hint").hidden, asked()]).toEqual([
    true,
    false,
    ["url", "when", "credential", "into"],
  ]);
  const kinds: [string, string[], Record<string, string>, object, string][] = [
    [
      "cron",
      ["when", "into"],
      { unit: "schedule", when: "0 9 * * 1", into: "week" },
      { kind: "cron", at: "0 9 * * 1", into: "~/week" },
      "sets the time at 0 9 * * 1, in UTC, into week",
    ],
    [
      "bag",
      ["from", "keep", "into"],
      { from: "/2/wind", keep: "5", into: "~/winds" },
      { kind: "bag", from: "/2/wind", keep: 5, into: "~/winds" },
      "keeps the last 5 of /2/wind, into winds",
    ],
    [
      "doc",
      ["doc", "into"],
      { doc: "members", into: "crew" },
      { kind: "doc", doc: "members", into: "~/crew" },
      "reads the doc members, into crew",
    ],
    [
      "post",
      ["from", "url", "credential", "headers", "into"],
      { from: "ask", url: "https://a.example/ask", credential: "k", headers: '{"X-V":"1"}', into: "answer" },
      {
        kind: "post",
        url: "https://a.example/ask",
        from: "~/ask",
        credential: "k",
        headers: { "X-V": "1" },
        into: "~/answer",
      },
      "posts ask to a.example with your credential k, each time it changes, into answer",
    ],
  ];
  $("#edit-up").click();
  for (const [kind, parts, fields, entry, words] of kinds) {
    $("#add").click();
    $('#as [data-as="source"]').click();
    say({ kind });
    expect(asked().toSorted()).toEqual(parts.toSorted());
    say(fields);
    $<HTMLInputElement>("#name").value = kind === "bag" ? "sources/bag" : kind;
    save();
    await until(() => cell(`sources/${kind}`), kind);
    expect(JSON.parse((await cell(`sources/${kind}`))!.json)).toEqual(entry);
    const li = () => $(`li[data-name="sources/${kind}"]`);
    await until(() => li()?.querySelector("output"), "its card");
    expect([li().querySelector("small")!.textContent, li().querySelector("output")!.textContent]).toEqual([
      `source, ${kind}`,
      words,
    ]);
    // opened again, it is as it was: saved so, it says the same
    $(`[aria-label="Edit sources/${kind}"]`).click();
    expect([$("#as").hidden, $<HTMLInputElement>("[data-field=kind]").value]).toEqual([true, kind]);
    save();
    await until(() => !turned(), "saved as it was");
    expect(JSON.parse((await cell(`sources/${kind}`))!.json)).toEqual(entry);
    await write(1, `sources/${kind}`, null);
    await until(() => !li(), "gone");
  }
  // an entry no source is said by is JSON, to be put right
  await add(1, "sources/odd", { json: '{"kind":"odd"}' });
  await until(() => $('li[data-name="sources/odd"]'), "odd");
  expect($('li[data-name="sources/odd"] small').textContent).toBe("json, shown as tree");
  await write(1, "sources/odd", null);
  // what isn't a number, or JSON, is said on the back
  const refused = async (fields: Record<string, string>, said: string) => {
    $("#add").click();
    $<HTMLInputElement>("#name").value = "x";
    $('#as [data-as="source"]').click();
    say(fields);
    save();
    await until(() => $("#editing-said").textContent, "refused");
    expect($("#editing-said").textContent).toStartWith(said);
    $("#edit-up").click();
  };
  await refused({ url: "https://a.example/", when: "soon", into: "x" }, 'how often is a number, as 10, and "soon" isn');
  await refused({ kind: "bag", from: "a", keep: "all", into: "x" }, 'how many to keep is a number, as 10, and "all"');
  await refused(
    { kind: "post", url: "https://a.example/", from: "a", credential: "k", headers: "{", into: "x" },
    "headers aren't JSON: ",
  );
});

test("a fetch says when what it feeds was last set, and is run at once by Run now, on a schedule or not", async () => {
  $("#add").click();
  $('#as [data-as="source"]').click();
  $<HTMLInputElement>("#name").value = "rate";
  // two hours between, opened again as two hours
  say({ url: "http://a.example/rate", unit: "hours", when: "2", into: "rate" });
  save();
  const li = () => $('li[data-name="sources/rate"]');
  await until(() => li() && !li().querySelector<HTMLElement>(".fed")!.hidden, "fetched");
  expect(net.asked).toEqual(["GET /rate"]);
  const at = new Date((await cell("rate"))!.at as string).toLocaleString();
  expect(li().querySelector(".fed")!.textContent).toBe(`rate last set ${at}`);
  $('[aria-label="Edit sources/rate"]').click();
  expect(["when", "unit"].map((f) => $<HTMLInputElement>(`[data-field="${f}"]`).value)).toEqual(["2", "hours"]);
  // kept to a schedule, it waits for it
  say({ unit: "schedule", when: "0 9 * * 1" });
  save();
  await until(
    async () => (await cell("sources/rate"))!.json.includes("0 9") && !turned(),
    "on a schedule, and turned back",
  );
  await Bun.sleep(20);
  expect(net.asked.length).toBe(1);
  const pressed = $('[aria-label="Run sources/rate now"]');
  pressed.focus();
  pressed.click();
  await until(async () => (await cell("rate"))!.json === '{"n":2}' && !pressed.isConnected, "run at once");
  // its card is drawn again as that comes, and the keys stay on its button
  expect(el.shadowRoot!.activeElement?.getAttribute("aria-label")).toBe("Run sources/rate now");
  // left, a card drawn again takes them back from nowhere
  const again = $('[aria-label="Run sources/rate now"]');
  again.blur();
  await write(1, "sources/rate", { shared: ["*"] });
  await until(() => !again.isConnected, "drawn again");
  expect(el.shadowRoot!.activeElement ?? null).toBeNull();
  // the entry says what it said, and one that fails says why, on its card
  expect(JSON.parse((await cell("sources/rate"))!.json).at).toBe("0 9 * * 1");
  net.status = 500;
  $('[aria-label="Run sources/rate now"]').click();
  await until(() => !li().querySelector<HTMLElement>(".late")!.hidden, "why");
  expect(li().querySelector(".late")!.textContent).toContain("a.example answered 500");
  // a cell that isn't a source is run by no one
  for (const [key, run] of [
    ["guests", true],
    ["sources/rate", 1],
  ] as const)
    expect(() => write(1, key, { run })).toThrow("run is asked of a source, a cell under sources/, and true");
});

test("a post is run at once only once a dialog has asked, as it may be charged for again", async () => {
  net.status = 200;
  await s.write(1, {
    doc: "credentials",
    kind: "a-credential",
    fields: { name: "claude", host: "a.example", header: "X-Key", value: "test-not-a-real-key", posts: true },
  });
  await add(1, "ask", { json: '"wind?"' });
  const post = { kind: "post", url: "https://a.example/ask", from: "~/ask", into: "~/answer", credential: "claude" };
  await add(1, "sources/post", { json: JSON.stringify(post) });
  const times = db.query<{ asked: number }, []>(`select asked from catboat_cell where path = 'sources/post'`);
  const asked = () => times.get()!.asked;
  const run = '[aria-label="Run sources/post now"]';
  const dialog = () => $<HTMLDialogElement>("#asking");
  await until(() => $(run), "listed");
  $(run).click();
  expect([dialog().open, $("#asking-said").textContent]).toEqual([
    true,
    "sources/post posts ask to a.example with your credential claude, each time it changes, into answer. Asked again, it may be charged for again.",
  ]);
  $("#not-now").click();
  expect([dialog().open, asked()]).toEqual([false, 0]);
  $(run).click();
  $<HTMLFormElement>("#ask").requestSubmit();
  expect(dialog().open).toBe(false);
  await until(() => asked() === 1, "asked to run");
  await until(() => db.query(`select 1 from catboat_cell where path = 'answer'`).get(), "answered");
  for (const name of ["sources/post", "answer", "ask"]) await write(1, name, null);
});

test("a page that names a source that isn't there adds it as one", async () => {
  place(`<the-cell name="sources/tick"></the-cell>`);
  await until(() => !$("#none").hidden, "missing");
  $("#add").click();
  // it is a source by its name, so it is asked for as one, and nothing else is offered
  expect([$("#as").hidden, !!$("edit-source"), $<HTMLInputElement>("#name").readOnly]).toEqual([true, true, true]);
  say({ kind: "cron", unit: "hours", when: "1", into: "tick" });
  save();
  await until(() => cell("sources/tick"), "added");
  expect(JSON.parse((await cell("sources/tick"))!.json)).toEqual({ kind: "cron", every: 3_600_000, into: "~/tick" });
  await write(1, "sources/tick", null);
  // one deeper is a cell like another
  place(`<the-cell name="sources/tick/notes"></the-cell>`);
  await until(() => !$("#none").hidden, "missing");
  $("#add").click();
  expect([$("#as").hidden, !!$("edit-text")]).toEqual([false, true]);
  // a source whose fields wouldn't round-trip through the form keeps its source front + Run button, and opens as JSON
  for (const [key, entry] of [
    ["sources/spaced", { kind: "fetch", url: "https://a.example/x ", every: 60_000, into: "~/spaced" }],
    ["sources/ms", { kind: "fetch", url: "https://a.example/ms", every: 1001, into: "~/ms" }],
  ] as const) {
    await add(1, key, { json: JSON.stringify(entry) });
    place(`<the-cell name="${key}"></the-cell>`);
    await until(() => $(`[aria-label="Edit ${key}"]`), "shown");
    expect($(`[aria-label="Run ${key} now"]`).hidden).toBe(false);
    $(`[aria-label="Edit ${key}"]`).click();
    expect(!!$("edit-json")).toBe(true);
    await write(1, key, null);
  }
  // an untouched Save on a post whose keys are in another order keeps the exact original JSON (and doesn't drop an in-flight post)
  const ordered = '{"kind":"post","url":"https://a.example/ask","from":"~/ask","into":"~/ans","credential":"k"}';
  await add(1, "sources/ord", { json: ordered });
  place(`<the-cell name="sources/ord"></the-cell>`);
  await until(() => $('[aria-label="Edit sources/ord"]'), "shown");
  $('[aria-label="Edit sources/ord"]').click();
  expect(!!$("edit-source")).toBe(true);
  save();
  await until(() => !turned(), "closed");
  expect((await cell("sources/ord"))!.json).toBe(ordered);
  await write(1, "sources/ord", null);
});
