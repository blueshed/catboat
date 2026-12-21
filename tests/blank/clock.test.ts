// The clock, written into the blank page through the door from its files (`examples/assemblies/clock/`), approved, and
// opened at /clock in happy-dom against the real server: a Swiss railway clock that keeps its own time, in the zone
// its attribute says, and sends and hears nothing on the page's socket as it ticks.
import { afterAll, beforeAll, expect, jest, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import { write } from "../../examples/assemblies/carry.ts";
import { blank } from "../../examples/blank/server.ts";
import { browser, drawn, enter, leave, sockets, states, until } from "../dom.ts";

const dir = `${tmpdir()}/catboat-blank-clock-${process.pid}`;
const { db, server, s, writer } = blank(`${dir}.sqlite`, { port: 0, root: "foo", store: folder(dir) });
const at = `http://localhost:${server.port}`;
const clock = () => document.querySelector("a-clock")!;
const face = (it = clock()) => it.shadowRoot!.querySelector("svg")!;
const said = () => face().querySelector("title")?.textContent;
/** The second hand: the last of the lines, drawn over the rest. */
const second = (it = clock()) => [...face(it).querySelectorAll("line")].at(-1)!.outerHTML;

beforeAll(async () => {
  const told = await write(`${at}${writer}`, new URL("../../examples/assemblies/clock", import.meta.url).pathname);
  const { key } = (JSON.parse(told) as { key: number }[])[0]!;
  await until(() => db.query(`select 1 from catboat_assembly where id = ? and tested is not null`).get(key), "tested");
  // its trial says the clock's own doc, and none of compute's, which are blank's, not the assembly's
  const { tested } = db
    .query<{ tested: string }, [number]>(`select tested from catboat_assembly where id = ?`)
    .get(key)!;
  for (const doc of ["doc_cells:", "doc_credentials:", "doc_needs:"]) expect(tested).not.toContain(doc);
  // approved by the first member, as a person approves it on their page
  s.write(1, { doc: "assemblies", kind: "an-assembly", key, fields: { approve: { draft: 1, version: 0 } } });
  s.close(1, ["assemblies"]);

  browser.link = "foo";
  enter(`${at}/clock`);
  const html = await (await fetch(`${at}/clock`, { headers: { cookie: "link=foo" } })).text();
  document.body.innerHTML = html.slice(html.indexOf(">", html.indexOf("<body")) + 1, html.indexOf("</body>"));
  await import("../../examples/blank/page.ts");
  await until(() => clock()?.shadowRoot?.querySelector("svg title"), "the clock");
  // and the page's docs are in, including the `members` presence update from opening the socket (todo 174)
  await until(() => [...document.querySelectorAll("catboat-doc")].every((d) => states.get(d)?.has("in")), "its docs");
  await until(() => document.querySelector('#members > a-member[data-present="1"]'), "present");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
  for (const end of ["", "-wal", "-shm"]) rmSync(`${dir}.sqlite${end}`, { force: true });
});

test("at /clock, a Swiss railway clock, telling Zurich's time", () => {
  expect(clock().getAttribute("data-zone")).toBe("Europe/Zurich");
  const now = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Zurich",
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date());
  // the minute may turn between the two
  expect([now, now.replace(/\d\d$/, (m) => String((+m + 59) % 60).padStart(2, "0"))]).toContain(said()!.slice(0, 5));
  expect(said()).toEndWith(" in Europe/Zurich");
  // a dial of 12 hours and 48 minutes, and three hands
  expect(face().querySelectorAll("line").length).toBe(63);
});

test("it ticks by itself: the page's socket sends and hears nothing", async () => {
  const socket = sockets.at(-1)!;
  let heard = 0;
  const onMessage = () => heard++;
  socket.addEventListener("message", onMessage);
  const send = socket.send.bind(socket);
  let sent = 0;
  socket.send = (...a) => {
    sent++;
    send(...a);
  };
  jest.useFakeTimers();
  try {
    // redraw once under fake timers so the active tick is driven by them, without detaching the clock
    clock().setAttribute("data-zone", clock().getAttribute("data-zone")!);
    await drawn();
    await drawn();
    const was = second();
    jest.advanceTimersByTime(1000);
    const then = second();
    expect(then).not.toBe(was);
    jest.advanceTimersByTime(1000);
    expect(second()).not.toBe(then);
  } finally {
    jest.useRealTimers();
    socket.removeEventListener("message", onMessage);
    socket.send = send;
  }
  expect([sent, heard]).toEqual([0, 0]);
});

test("its zone is an attribute: another redraws it", async () => {
  clock().setAttribute("data-zone", "Asia/Tokyo");
  await until(() => said()?.endsWith(" in Asia/Tokyo"), "Tokyo's time");
  expect(said()).toEndWith(" in Asia/Tokyo");
  clock().setAttribute("data-zone", "Europe/Zurich");
  await until(() => said()?.endsWith(" in Europe/Zurich"), "Zurich's again");
  expect(said()).toEndWith(" in Europe/Zurich");
});

test("taken off the page it stops, and put back it goes again", () => {
  jest.useFakeTimers();
  try {
    const it = clock();
    const where = it.parentElement!;
    it.remove();
    const was = second(it);
    jest.advanceTimersByTime(2000);
    expect(second(it)).toBe(was);
    // put back: redraws and resumes ticking
    where.append(it);
    const afterAttach = second(it);
    expect(afterAttach).not.toBe(was);
    jest.advanceTimersByTime(1000);
    expect(second(it)).not.toBe(afterAttach);
  } finally {
    jest.useRealTimers();
  }
});
