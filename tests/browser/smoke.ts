// Real-browser smoke suite built on `Bun.WebView` (zero npm dependencies, pure Bun).
// Uses Bun's native WebView (`webkit` on macOS, `chrome` on Linux; override with `WEBVIEW_BACKEND=chrome|webkit`).
// Verifies what Happy-DOM cannot: real CSP + SHA-256 import map + Blob Worker `connect-src 'none'` inside Blank's
// Preview iframe, that a draft there can't navigate its frame to another server, real Popover Top Layer + double-Escape disarm, real `:state(in)` CustomStateSet CSS, real
// `dialog::backdrop`, and zero runtime/console/same-origin HTTP errors or horizontal overflow across all 6 example
// apps at desktop (1280×800) and phone (375×812) viewports; and on blank, one of each module (the import map's), and
// Compute, Credentials and Needs, each loaded when first opened, within the page, a cell's line drawn in sight. In Chrome
// each app is also a phone touched by a finger: its bar and fields, and an event held and dragged in Japan and Calendar.
// Then every example is started by its own `main.ts`, and every assembly brought into Blank through its door, and each is used
// as `EXAMPLES` and `ASSEMBLIES` say.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";

import { SQL } from "bun";
import { folder } from "catboat/files";

import { write as writeFolder } from "../../examples/assemblies/carry.ts";
import { propose } from "../../examples/assemblies/door.ts";
import { write as writeLists } from "../../examples/assemblies/lists.ts";
import { blank } from "../../examples/blank/server.ts";
import { cafe } from "../../examples/cafe/server.ts";
import { calendar } from "../../examples/calendar/server.ts";
import { japan } from "../../examples/japan/server.ts";
import { lists } from "../../examples/lists/server.ts";
import { northwind } from "../../examples/northwind/server.ts";
import { shown } from "../core/assemblies/assemblies-harness.ts";

/** Chrome alone can be made a phone here, touched by a finger. */
const CHROME =
  process.env.WEBVIEW_BACKEND === "chrome" || (!process.env.WEBVIEW_BACKEND && process.platform === "linux");

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

async function waitFor<T>(fn: () => Promise<T>, label: string, timeoutMs = 10_000): Promise<NonNullable<T>> {
  const start = Date.now();
  let lastErr: unknown;
  while (Date.now() - start < timeoutMs) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (e) {
      lastErr = e;
    }
    await Bun.sleep(50);
  }
  const detail = lastErr ? (lastErr instanceof Error ? lastErr.message : Bun.inspect(lastErr)) : "";
  throw new Error(`Timed out waiting for ${label}${detail ? ` (${detail})` : ""}`);
}

/** Collects a page's uncaught errors and unhandled rejections, in WebKit and Chrome. */
const ERROR_HOOKS = `(() => {
  if (window.__smokeErrors) return;
  window.__smokeErrors = [];
  window.addEventListener("error", (e) => window.__smokeErrors.push("error: " + (e.message || e.error)));
  window.addEventListener("unhandledrejection", (e) => window.__smokeErrors.push("rejection: " + e.reason));
})()`;
const installPageErrorHooks = (view: Bun.WebView) => view.evaluate(ERROR_HOOKS);
/** In Chrome, before any script of a page runs, so that one that fails as it loads is heard. */
async function hearFromTheStart(view: Bun.WebView) {
  if (!CHROME) return;
  await view.navigate("about:blank");
  await view.cdp("Page.enable");
  await view.cdp("Page.addScriptToEvaluateOnNewDocument", { source: ERROR_HOOKS });
}

async function collectFailures(view: Bun.WebView, origin: string, consoleErrors: string[], allowCsp = false) {
  const page = await view.evaluate<{ errors: string[]; badHttp: string[] }>(`(() => ({
    errors: window.__smokeErrors ?? [],
    badHttp: performance
      .getEntriesByType("resource")
      .filter((r) => r.name.startsWith(${JSON.stringify(origin)}) && typeof r.responseStatus === "number" && r.responseStatus >= 400)
      .map((r) => r.responseStatus + " " + r.name),
  }))()`);

  const allErrors = [...consoleErrors, ...page.errors].filter((msg) =>
    allowCsp
      ? !msg.includes("Refused to connect to") &&
        !msg.includes("Content Security Policy") &&
        !msg.includes("Fetch API cannot load")
      : true,
  );
  return { errors: allErrors, badHttp: page.badHttp };
}

async function testBlankPreviewAndPopover(view: Bun.WebView, consoleErrors: string[], dir: string) {
  const srv = blank(":memory:", { port: 0, root: "foo", store: folder(`${dir}/blank-preview`) });
  const origin = `http://localhost:${srv.server.port}`;
  try {
    // Assembly with SQL, a component, a canvas, and a Blob Worker that verifies `connect-src 'none'` blocks fetch().
    await srv.s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      fields: {
        says: "Smoke assembly with canvas and worker.",
        code: {
          "smoke.migration.sql": `create table smoke_card (id integer primary key, text text not null);
            insert into smoke_card (text) values ('Hello from preview');`,
          "smoke.sql": `create view doc_smoke (who, doc, kind, key, fields) as
            select a.who, 'smoke', 'a-card', c.id, json_object('text', c.text) from asks a, smoke_card c;`,
          "a-card.js": `import { define, template, Thing } from "catboat/thing";
            const display = template('<span part="words"></span>');
            define("a-card", class extends Thing {
              constructor() { super(display); }
              render() { this.$("words").textContent = this.field("text") ?? ""; }
            });`,
          "home-page.js": `import { define } from "catboat/thing";
            define("home-page", class extends HTMLElement {
              connectedCallback() {
                this.setAttribute("data-catboat-page", "");
                if (this.firstChild) return;
                this.innerHTML =
                  '<main><h1>Smoke</h1><catboat-doc id="smoke" doc="smoke"></catboat-doc><canvas id="cv" width="16" height="16"></canvas></main>';
                const ctx = document.getElementById("cv").getContext("2d");
                ctx.fillStyle = "#1d5fd1";
                ctx.fillRect(0, 0, 16, 16);
                const pixel = ctx.getImageData(4, 4, 1, 1).data[3];
                const probeUrl = (document.documentElement.dataset.origin || location.origin) + "/in/foo";
                const workerSrc = 'self.onmessage = async (e) => { let blocked = false; try { await fetch(e.data); } catch { blocked = true; } self.postMessage({ pong: true, blocked }); };';
                const w = new Worker(URL.createObjectURL(new Blob([workerSrc], { type: "text/javascript" })));
                w.onmessage = (ev) => {
                  w.terminate();
                  const poll = () => {
                    const card = document.querySelector("a-card")?.shadowRoot?.querySelector('[part="words"]')?.textContent ?? "";
                    if (!card) return setTimeout(poll, 20);
                    if (window.parent !== window) {
                      const member = document.querySelector("a-member")?.shadowRoot;
                      if (!member?.querySelector('[part="words"]').textContent) return setTimeout(poll, 20);
                      const qr = getComputedStyle(member.querySelector('[part~="qr"]')).display;
                      window.parent.postMessage({ __smokePreview: { card, pixel, worker: ev.data, qr } }, "*");
                    }
                  };
                  poll();
                };
                w.postMessage(probeUrl);
              }
            });`,
        },
      },
    });
    await waitFor(
      async () =>
        Boolean(
          srv.db.query<{ tested: string | null }, []>(`select tested from catboat_assembly where id = 1`).get()?.tested,
        ),
      "assembly 1 settled",
    );

    consoleErrors.length = 0;
    await view.navigate(`${origin}/in/foo`);
    await view.resize(1280, 800);
    await installPageErrorHooks(view);
    await view.evaluate(`(() => {
      window.__smokePreviewResult = null;
      window.addEventListener("message", (e) => {
        if (e.data && e.data.__smokePreview) window.__smokePreviewResult = e.data.__smokePreview;
      });
    })()`);

    await waitFor(
      async () =>
        Boolean(
          await view.evaluate(
            `Boolean(document.querySelector("catboat-doc:state(in)")) && !document.getElementById("assemblies-btn").hidden && document.querySelector("#assemblies > an-assembly") !== null`,
          ),
        ),
      "Blank connected with waiting assembly",
    );

    // Open #assemblies-panel via real Popover API
    await view.evaluate(`document.getElementById("assemblies-btn").click()`);
    await waitFor(
      async () => Boolean(await view.evaluate(`document.getElementById("assemblies-panel").matches(":popover-open")`)),
      "assemblies popover open",
    );

    // Verify double-Escape disarming inside real Top Layer Popover
    await view.evaluate(`(() => {
      const btn = document.querySelector("an-assembly").shadowRoot.querySelector('[part~="drop"]');
      btn.focus();
      btn.click();
    })()`);
    const armed = String(
      await view.evaluate(
        `document.querySelector("an-assembly").shadowRoot.querySelector('[part~="drop"]').textContent.trim()`,
      ),
    );
    assert(armed === "Remove?", `Expected armed drop label "Remove?", got ${JSON.stringify(armed)}`);

    await view.press("Escape");
    await Bun.sleep(60);
    const afterFirstEsc = await view.evaluate<{ open: boolean; label: string }>(`({
      open: document.getElementById("assemblies-panel").matches(":popover-open"),
      label: document.querySelector("an-assembly").shadowRoot.querySelector('[part~="drop"]').textContent.trim(),
    })`);
    assert(afterFirstEsc.open === true, "First Escape should keep #assemblies-panel open while disarming drop");
    assert(afterFirstEsc.label !== "Remove?", "First Escape should disarm drop button");

    await view.press("Escape");
    await Bun.sleep(60);
    const openAfterSecondEsc = Boolean(
      await view.evaluate(`document.getElementById("assemblies-panel").matches(":popover-open")`),
    );
    assert(openAfterSecondEsc === false, "Second Escape should dismiss #assemblies-panel");

    // Reopen panel and launch Preview
    await view.evaluate(`document.getElementById("assemblies-btn").click()`);
    await waitFor(
      async () => Boolean(await view.evaluate(`document.getElementById("assemblies-panel").matches(":popover-open")`)),
      "assemblies popover reopened",
    );
    await view.evaluate(`document.querySelector("an-assembly").shadowRoot.querySelector('[part~="try"]').click()`);

    await waitFor(
      async () =>
        Boolean(
          await view.evaluate(
            `(document.querySelector("an-assembly").shadowRoot.querySelector('[part="ran"]')?.textContent ?? "").includes("It runs on the page.")`,
          ),
        ),
      "Preview frame settled",
    );

    const previewBackdrop = String(
      await view.evaluate(
        `getComputedStyle(document.querySelector("an-assembly").shadowRoot.querySelector('[part="trying"]'), "::backdrop").backgroundColor`,
      ),
    );
    assert(
      previewBackdrop !== "rgba(0, 0, 0, 0)" && previewBackdrop !== "transparent",
      `Preview dialog::backdrop should be non-transparent, got ${previewBackdrop}`,
    );

    // Check Agent popover trial ID is populated
    await view.evaluate(
      `document.querySelector("an-assembly").shadowRoot.querySelector('[part="agent-toggle"]').click()`,
    );
    const trialId = await waitFor(
      async () =>
        String(
          await view.evaluate(
            `(document.querySelector("an-assembly").shadowRoot.querySelector('[part="trial"]')?.textContent ?? "").trim()`,
          ),
        ),
      "Preview Agent trial ID",
    );
    assert(trialId.length >= 8, `Expected non-empty trial ID, got ${JSON.stringify(trialId)}`);

    // Wait for sandboxed Preview iframe report (card rendered, canvas drawn, Blob Worker ran & CSP blocked fetch)
    const frameCheck = await waitFor(
      async () =>
        await view.evaluate<{
          card: string;
          pixel: number;
          worker: { pong: boolean; blocked: boolean };
          qr: string;
        } | null>(`window.__smokePreviewResult`),
      "Preview iframe card + canvas + worker result",
    );
    assert(frameCheck.card === "Hello from preview", `Preview card mismatch: ${frameCheck.card}`);
    assert(frameCheck.qr === "none", "Preview offers a QR code of a link that opens nothing");
    assert(frameCheck.pixel === 255, `Preview canvas alpha expected 255, got ${frameCheck.pixel}`);
    assert(
      frameCheck.worker.pong === true && frameCheck.worker.blocked === true,
      `Expected worker pong + CSP-blocked fetch, got ${JSON.stringify(frameCheck.worker)}`,
    );

    // Approve directly from Preview bar and verify live page renders <a-card>
    await view.evaluate(
      `document.querySelector("an-assembly").shadowRoot.querySelector('[part="trying"] [part~="approve"]').click()`,
    );
    await waitFor(
      async () =>
        Boolean(
          await view.evaluate(
            `document.querySelector("a-card")?.shadowRoot?.querySelector('[part="words"]')?.textContent === "Hello from preview"`,
          ),
        ),
      "Live approved <a-card> rendered",
    );

    const { errors, badHttp } = await collectFailures(view, origin, consoleErrors, true);
    assert(errors.length === 0, `Blank Preview had unexpected errors:\n${errors.join("\n")}`);
    assert(badHttp.length === 0, `Blank Preview had same-origin HTTP failures:\n${badHttp.join("\n")}`);
    console.log("  ✓ blank preview (CSP, import map, Blob Worker connect-src 'none', double-Escape popover, approve)");
  } finally {
    await srv.server.stop(true);
    srv.db.close();
  }
}

/** A draft that would carry the copy's data to another server in an address, each way a frame may send itself, or that
 * leaves its page: nothing reaches that server, and Preview closes, saying so. A link to a place in the page moves within
 * it, and Preview stays open. */
async function testPreviewGoesNowhere(view: Bun.WebView, dir: string) {
  const reached: string[] = [];
  const elsewhere = Bun.serve({ port: 0, fetch: ({ url }) => (reached.push(url), new Response("reached")) });
  const srv = blank(":memory:", { port: 0, root: "foo", store: folder(`${dir}/blank-nowhere`) });
  const ways = {
    "its location": `location = to`,
    "a link": `document.body.append(Object.assign(document.createElement("a"), { href: to, id: "out" }));
      document.getElementById("out").click()`,
    "a refresh": `document.head.append(Object.assign(document.createElement("meta"), { httpEquiv: "refresh", content: "0;url=" + to }))`,
    "loading itself again": `location.reload()`,
    "a blank page": `location = "about:blank"`,
  };
  try {
    for (const go of Object.values(ways))
      await srv.s.write(1, {
        doc: "assemblies",
        kind: "an-assembly",
        fields: {
          says: "Goes elsewhere.",
          code: {
            "home-page.js": `import { define } from "catboat/thing";
              define("home-page", class extends HTMLElement {
                connectedCallback() {
                  this.setAttribute("data-catboat-page", "");
                  if (this.firstChild) return;
                  this.innerHTML = '<main><a id="within" href="#/within">Within</a></main>';
                  addEventListener("message", (e) => {
                    if (e.data === "within") document.getElementById("within").click();
                    if (e.data !== "go") return;
                    const who = document.querySelector("a-member")?.dataset.name;
                    const to = "http://127.0.0.1:${elsewhere.port}/?" + encodeURIComponent(location.hash + " " + who);
                    parent.postMessage({ __smokeGoing: to }, "*");
                    setTimeout(() => { ${go}; }, 50);
                  });
                }
              });`,
          },
        },
      });
    await waitFor(
      async () => !srv.db.query(`select 1 from catboat_assembly where tested is null`).get(),
      "the drafts that go elsewhere settled",
    );
    await view.navigate(`http://localhost:${srv.server.port}/in/foo`);
    await view.resize(1280, 800);
    await view.evaluate(`(() => {
      window.addEventListener("message", (e) => e.data?.__smokeGoing && (window.__smokeGoing = e.data.__smokeGoing));
    })()`);
    for (const [n, way] of Object.keys(ways).entries()) {
      const row = `document.querySelector('#assemblies > an-assembly[key="${n + 1}"]').shadowRoot`;
      const ran = async () => String(await view.evaluate(`${row}.querySelector('[part~="ran"]').textContent`));
      await waitFor(
        async () => Boolean(await view.evaluate(`Boolean(document.querySelector("catboat-doc:state(in)") && ${row})`)),
        `the draft that goes by ${way}`,
      );
      await view.evaluate(`document.getElementById("assemblies-panel").showPopover()`);
      await view.evaluate(`${row}.querySelector('[part~="try"]').click()`);
      await waitFor(async () => (await ran()).includes("It runs on the page."), `Preview settled, before ${way}`);
      const tell = (words: string) =>
        view.evaluate(`${row}.querySelector("iframe").contentWindow.postMessage("${words}", "*")`);
      await view.evaluate(`window.__smokeGoing = ""`);
      await tell("within");
      await Bun.sleep(200);
      assert((await ran()).includes("It runs on the page."), `A link within the page closed Preview: ${await ran()}`);
      await tell("go");
      const to = await waitFor(async () => String(await view.evaluate(`window.__smokeGoing`)), `it goes by ${way}`);
      assert(to.includes(encodeURIComponent("#/within")), `A link to a place in the page didn't move within it: ${to}`);
      await waitFor(async () => (await ran()).includes("the draft navigated away"), `Preview closed after ${way}`);
      await Bun.sleep(100);
      assert(reached.length === 0, `Preview reached another server by ${way}: ${reached.join(", ")}`);
      await view.evaluate(`${row}.querySelector('[part~="close"]').click()`);
    }
    console.log(`  ✓ blank preview goes nowhere (${Object.keys(ways).join(", ")}), and moves within its page`);
  } finally {
    await srv.server.stop(true);
    await elsewhere.stop(true);
    srv.db.close();
  }
}

/** Do something with a schema of its own in PostgreSQL, and a role of its own to try drafts as: both are gone after. */
async function inSchema(url: string, use: (name: string, trialUrl: string) => Promise<void>) {
  const name = `cb_smoke_${crypto.randomUUID().slice(0, 8)}`;
  await using sql = new SQL(url);
  await sql.unsafe(`create role "${name}" login password 'trial'`);
  const as = new URL(url);
  [as.username, as.password] = [name, "trial"];
  try {
    await use(name, as.href);
  } finally {
    await sql.unsafe(`drop schema if exists "${name}" cascade`);
    await sql.unsafe(`drop owned by "${name}" cascade`);
    await sql.unsafe(`drop role "${name}"`);
  }
}

/** The same on PostgreSQL, where there is one (`POSTGRES_URL`): a draft's own table, doc and element are drawn in Preview, and
 * live once it is approved. In a schema of its own, and with a role of its own to try it as. */
async function testPreviewOnPostgres(
  view: Bun.WebView,
  consoleErrors: string[],
  dir: string,
  url: string,
  name: string,
  trialUrl: string,
) {
  const { blankPostgres } = await import("catboat/blank/postgres");
  const sql = new SQL(url);
  const trialSql = new SQL(trialUrl);
  const started = await blankPostgres(sql, {
    port: 0,
    root: "foo",
    schema: name,
    trialSql,
    store: folder(`${dir}/blank-postgres`),
  });
  const origin = `http://localhost:${started.server.port}`;
  try {
    await started.s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      fields: {
        says: "A card, on PostgreSQL.",
        code: {
          "smoke.migration.sql": `create table smoke_card (id integer primary key, text text not null);
            insert into smoke_card values (1, 'Hello from PostgreSQL');`,
          "smoke.sql": `create view doc_smoke (who, doc, kind, key, fields) as
            select a.who, 'smoke', 'a-card', c.id, jsonb_build_object('text', c.text) from asks a cross join smoke_card c;`,
          "a-card.js": `import { define, template, Thing } from "catboat/thing";
            const display = template('<span part="words"></span>');
            define("a-card", class extends Thing {
              constructor() { super(display); }
              render() {
                const words = (this.$("words").textContent = this.field("text") ?? "");
                if (window.parent !== window) window.parent.postMessage({ __smokeCard: words }, "*");
              }
            });`,
          "home-page.js": `import { define } from "catboat/thing";
            define("home-page", class extends HTMLElement {
              connectedCallback() {
                this.setAttribute("data-catboat-page", "");
                if (!this.firstChild) this.innerHTML = '<main><catboat-doc id="smoke" doc="smoke"></catboat-doc></main>';
              }
            });`,
        },
      },
    });
    const tried = await waitFor(async () => {
      const [row] = (await sql.unsafe(`select tested, fails from "${name}".catboat_assembly`)) as {
        tested: string | null;
        fails: number;
      }[];
      return row?.tested == null ? null : row;
    }, "the draft on PostgreSQL is tried");
    assert(tried.fails === 0, `The draft on PostgreSQL failed its trial: ${tried.tested}`);

    consoleErrors.length = 0;
    await view.navigate(`${origin}/in/foo`);
    await view.resize(1280, 800);
    await installPageErrorHooks(view);
    await view.evaluate(`(() => {
      window.addEventListener("message", (e) => e.data?.__smokeCard && (window.__smokeCard = e.data.__smokeCard));
    })()`);
    const row = `document.querySelector("#assemblies > an-assembly")?.shadowRoot`;
    await waitFor(async () => Boolean(await view.evaluate(`Boolean(${row})`)), "the draft on PostgreSQL is listed");
    await view.evaluate(`document.getElementById("assemblies-panel").showPopover()`);
    await view.evaluate(`${row}.querySelector('[part~="try"]').click()`);
    const seen = await waitFor(async () => await view.evaluate(`window.__smokeCard`), "Preview draws the card");
    assert(seen === "Hello from PostgreSQL", `Preview on PostgreSQL drew ${JSON.stringify(seen)}`);
    const approve = `${row}.querySelector('[part="trying"] [part~="approve"]')`;
    await waitFor(async () => Boolean(await view.evaluate(`!${approve}.disabled`)), "Preview offers Approve");
    await view.evaluate(`${approve}.click()`);
    await waitFor(
      async () =>
        (await view.evaluate(
          `document.querySelector("#smoke a-card")?.shadowRoot.querySelector('[part="words"]').textContent`,
        )) === seen,
      "the card is live once approved",
    );
    const { errors, badHttp } = await collectFailures(view, origin, consoleErrors, true);
    assert(errors.length === 0, `Preview on PostgreSQL had errors:\n${errors.join("\n")}`);
    assert(badHttp.length === 0, `Preview on PostgreSQL had HTTP failures:\n${badHttp.join("\n")}`);
    console.log("  ✓ blank preview on PostgreSQL (a draft's table, doc and element drawn, and approved)");
  } finally {
    await started.stop();
    await trialSql.close();
    await sql.close();
  }
}

/** A draft that draws two pages is previewed on each, and again once another assembly is approved: Preview is drawn over, and
 * stays open. Chrome says a frame emptied, then filled, has loaded twice, as it does where a draft goes elsewhere (review
 * 097, finding 5). Approved, a note moved in its doc by another keeps the keys of whoever is writing in it. */
async function testPreviewAgainAndMoved(view: Bun.WebView, dir: string) {
  const srv = blank(":memory:", { port: 0, root: "foo", store: folder(`${dir}/blank-again`) });
  const write = (doc: string, kind: string, key: number | null, fields: Record<string, unknown>) =>
    srv.s.write(1, key == null ? { doc, kind, fields } : { doc, kind, key, fields });
  const page = (tag: string, holds: string) =>
    `import { define } from "catboat/thing"; define("${tag}", class extends HTMLElement {
      connectedCallback() { this.setAttribute("data-catboat-page", ""); if (!this.firstChild) this.innerHTML = '${holds}'; } });`;
  try {
    await write("assemblies", "an-assembly", null, {
      says: "Notes, in an order, and a page about them.",
      code: {
        "note.migration.sql": `create table note (id integer primary key, text text not null, at integer not null);
          insert into note (text, at) values ('one', 1), ('two', 2), ('three', 3);`,
        "notes.sql": `create view doc_notes (who, doc, kind, key, fields, sort) as
            select a.who, 'notes', 'a-note', n.id, json_object('text', n.text), n.at from asks a, note n;
          create trigger edit_note instead of update on doc_notes begin
            update note set at = new.fields ->> 'at' where id = old.key; end;`,
        "a-note.js": `import { define, template, Thing } from "catboat/thing"; const display = template('<input part="text">');
          define("a-note", class extends Thing { constructor() { super(display); }
            render() { this.fillIn(this.$("text"), this.field("text") ?? ""); } });`,
        "home-page.js": page("home-page", '<main><h1>Notes</h1><catboat-doc doc="notes"></catboat-doc></main>'),
        "about-page.js": page("about-page", "<main><h1>About</h1></main>"),
      },
    });
    await write("assemblies", "an-assembly", null, { says: "A colour.", code: { "look.css": "h1 { color: teal; }" } });
    await waitFor(
      async () =>
        srv.db.query<{ n: number }, []>(`select count(tested) n from catboat_assembly`).get()!.n === 2 || null,
      "both drafts tested",
    );
    await view.navigate(`http://localhost:${srv.server.port}/in/foo`);
    await view.resize(1280, 800);
    const own = `document.querySelector('an-assembly[key="1"]').shadowRoot`;
    const press = (part: string) => view.evaluate(`${own}.querySelector('[part~="${part}"]').click()`);
    const says = (words: string) =>
      waitFor(async () => {
        const said = String(await view.evaluate(`${own}.querySelector('[part~="ran"]').textContent`));
        assert(said.startsWith(words), `it says "${said}"`);
        return true;
      }, `Preview says "${words}"`);
    await waitFor(
      () =>
        view.evaluate(
          `Boolean(document.querySelector("catboat-doc:state(in)") && document.querySelector('an-assembly[key="1"]')?.shadowRoot)`,
        ),
      "the drafts listed",
    );
    await view.evaluate(`document.getElementById("assemblies-btn").click()`);
    await press("try");
    await says("It runs on the page.");
    await view.evaluate(`(() => {
      const at = ${own}.querySelector('[part~="at"]');
      at.value = "/about";
      at.dispatchEvent(new Event("change"));
    })()`);
    await says("It runs on the page at /about.");
    await write("assemblies", "an-assembly", 2, { approve: { draft: 1, version: 0 } });
    await says("Another assembly has been approved");
    await press("again");
    await says("It runs on the page at /about.");

    // approved where it was seen, it goes to that page
    await waitFor(
      () => view.evaluate(`!${own}.querySelector('[part="trying"] [part~="approve"]').disabled`),
      "Approve, once it is seen",
    );
    await view.evaluate(`${own}.querySelector('[part="trying"] [part~="approve"]').click()`);
    await waitFor(() => view.evaluate(`location.pathname === "/about"`), "the page approved is gone to");
    await view.navigate(`http://localhost:${srv.server.port}/`);
    const order = () =>
      view.evaluate<string>(`[...document.querySelectorAll("a-note")].map((el) => el.dataset.text).join()`);
    await waitFor(async () => (await order()) === "one,two,three" || null, "the notes in their order");
    await view.evaluate(`void document.querySelector("a-note").shadowRoot.querySelector("input").focus()`);
    await write("notes", "a-note", 1, { at: 9 });
    await waitFor(async () => (await order()) === "two,three,one" || null, "the first note moved to the end");
    const writing = await view.evaluate<string>(`document.activeElement.dataset?.text ?? "nothing"`);
    assert(writing === "one", `a note moved while it is written in keeps the keys, but ${writing} has them`);
    console.log("  ✓ blank preview drawn again, on each page it draws, and a note moved while it is written in");
  } finally {
    await srv.server.stop(true);
    srv.db.close();
  }
}

/** A Preview that settles as its draft is written again: what it says then comes late, and isn't taken for the newer draft, which
 * nobody has seen run. The newer fails on the page, so only the older says that it was seen. */
async function testPreviewSettlesLate(view: Bun.WebView, dir: string) {
  const srv = blank(":memory:", { port: 0, root: "foo", store: folder(`${dir}/blank-late`) });
  const draft = (key: number | null, then: string) =>
    srv.s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      ...(key != null && { key }),
      fields: {
        says: "A page.",
        code: {
          "home-page.js": `import { define } from "catboat/thing";
            define("home-page", class extends HTMLElement {
              connectedCallback() { this.setAttribute("data-catboat-page", ""); ${then} } });`,
        },
      },
    });
  const tried = (n: number) =>
    waitFor(
      async () =>
        srv.db.query(`select 1 from catboat_assembly where draft = ? and tested is not null and not fails`).get(n),
      `draft ${n} is tried`,
    );
  const seen = () => srv.db.query(`select draft from catboat_assembly_seen`).all();
  try {
    await draft(null, "this.textContent = 'one';");
    await tried(1);
    await view.navigate(`http://localhost:${srv.server.port}/in/foo`);
    await view.resize(1280, 800);
    const own = `document.querySelector('an-assembly[key="1"]')?.shadowRoot`;
    await waitFor(() => view.evaluate(`Boolean(${own})`), "the draft is listed");
    // what says that it was seen is held, as a slow connection holds it
    await view.evaluate(`(() => {
      const { send } = WebSocket.prototype;
      window.__held = [];
      WebSocket.prototype.send = function (said) {
        if (JSON.parse(said).seen) window.__held.push(() => send.call(this, said));
        else send.call(this, said);
      };
    })()`);
    await view.evaluate(`document.getElementById("assemblies-btn").click()`);
    await view.evaluate(`${own}.querySelector('[part~="try"]').click()`);
    await waitFor(() => view.evaluate(`window.__held.length === 1`), "the first draft has run");
    await draft(1, "if (parent !== window) throw new Error('not this one');");
    await tried(2);
    const ran = `${own}.querySelector('[part~="ran"]').textContent`;
    await waitFor(() => view.evaluate(`${ran}.startsWith("It fails")`), "the second draft is drawn, and fails");
    await view.evaluate(`window.__held.splice(0).forEach((go) => go())`);
    await Bun.sleep(300); // long enough to be heard, as nothing is answered where it is refused
    assert(seen().length === 0, `the second draft was taken as seen: ${JSON.stringify(seen())}`);
    const approve = `${own}.querySelector('[part="trying"] [part~="approve"]')`;
    assert(
      await view.evaluate(`${approve}.disabled || ${approve}.hidden`),
      "Preview offers Approve of a draft that failed",
    );
    const refused = await approveSecond();
    assert(refused.includes("preview"), `approving it said "${refused}"`);
    console.log("  ✓ blank preview that settles late, as its draft was written again, isn't taken for the newer");
  } finally {
    await srv.server.stop(true);
    srv.db.close();
  }

  /** What approving the second draft is refused with. */
  function approveSecond() {
    const approve = { approve: { draft: 2, version: 0 } };
    return srv.s.write(1, { doc: "assemblies", kind: "an-assembly", key: 1, fields: approve }).then(
      () => "nothing",
      (e: Error) => e.message.toLowerCase(),
    );
  }
}

/** A field of a thing's form written in, and its Save pressed, by a pointer and keys: what was typed is what is kept. A script's `click()` moves nobody out of the field, so it doesn't see one emptied as it is left. */
async function savesWhatIsTyped(view: Bun.WebView, thing: string, field: string, name: string, save: string) {
  for (const width of [375, 1280]) {
    await view.resize(width, 800);
    await Bun.sleep(50);
    const cut = await view.evaluate<string>(`(() => {
      const el = document.querySelector(${JSON.stringify(thing)});
      const edge = el.getBoundingClientRect().right + 1;
      return [...el.shadowRoot.querySelectorAll("input, select, textarea, button")]
        .filter((e) => e.getBoundingClientRect().right > edge)
        .map((e) => e.getAttribute("part")).join(", ");
    })()`);
    assert(cut === "", `${thing} at ${width} is wide enough for its fields, but for: ${cut}`);
  }
  // where it is once it has stopped moving: on a phone, Calendar's event slides in
  const place = (part: string) =>
    view.evaluate<[number, number]>(`(() => {
      const el = document.querySelector(${JSON.stringify(thing)}).shadowRoot.querySelector('[part~="${part}"]');
      el.scrollIntoView({ block: "center" });
      const box = el.getBoundingClientRect();
      return [box.x + box.width / 2, box.y + box.height / 2];
    })()`);
  const press = async (part: string) => {
    let was = "";
    const at = await waitFor(async () => {
      const now = await place(part);
      const still = String(now) === was;
      was = String(now);
      return still ? now : null;
    }, `${part} of ${thing} to be still`);
    await view.click(...at);
  };
  await press(field);
  await view.type("typed here");
  await press(save);
  await waitFor(
    async () =>
      (await view.evaluate<string | null>(
        `document.querySelector(${JSON.stringify(thing)})?.getAttribute("data-${name}") ?? ""`,
      ))!.includes("typed here"),
    `${thing} keeps what was typed in ${field}`,
  );
}

/** A dialog that adds a thing, opened by its button: Esc and Cancel close it, and a name typed and Enter adds it. */
async function addsInDialog(view: Bun.WebView, button: string, dialog: string, name: string, thing: string) {
  const says = (now: string) => view.evaluate<boolean>(`document.querySelector("${dialog}").matches("${now}")`);
  const opens = async () => {
    await view.click(button);
    await waitFor(() => says("[open]"), `${dialog} to open`);
    assert(await says(":has([autofocus]:focus)"), `${dialog} is ready to be typed in`);
  };
  const closed = (by: string) => waitFor(() => says(":not([open])"), `${dialog} to close by ${by}`);
  await opens();
  await view.press("Escape");
  await closed("Esc");
  await opens();
  await view.click(`${dialog} .dialog-actions button:not(.primary)`);
  await closed("Cancel");
  await opens();
  await view.type(name);
  await view.press("Enter");
  await closed("Enter");
  await waitFor(() => view.evaluate(`Boolean(document.querySelector('${thing}'))`), `${thing}, added in ${dialog}`);
}

/** The app on a phone touched by a finger: each word of its bar is in the middle of what is pressed, and no field's
 * letters are so small that an iPhone zooms in on it (under 16px). Then `more`, by finger. */
async function byFinger(view: Bun.WebView, name: string, more?: (view: Bun.WebView) => Promise<void>) {
  await view.cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  await view.cdp("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  try {
    await waitFor(() => view.evaluate(`matchMedia("(pointer: coarse)").matches`), `${name} touched by a finger`);
    const wrong = await view.evaluate<string>(`(() => {
      const wrong = [];
      for (const el of document.querySelectorAll("nav a, nav button")) {
        const words = [...el.childNodes].filter((n) => n.nodeType === 3 && n.data.trim());
        const box = el.getBoundingClientRect();
        if (!words.length || !box.width) continue;
        const range = document.createRange();
        range.selectNodeContents(words[0]);
        const at = range.getBoundingClientRect();
        if (at.height && Math.abs(at.top + at.bottom - box.top - box.bottom) > 3)
          wrong.push(words[0].data.trim() + " isn't in the middle of its button");
      }
      const fields = (root) => {
        for (const el of root.querySelectorAll("*")) {
          if (el.shadowRoot) fields(el.shadowRoot);
          if (!el.matches("input:not([type=checkbox], [type=radio], [type=file], [type=hidden], [type=range], [type=color]), select, textarea")) continue;
          const px = parseFloat(getComputedStyle(el).fontSize);
          if (px < 16) wrong.push((el.id || el.name || el.getAttribute("part") || el.localName) + " has letters of " + px + "px");
        }
      };
      fields(document);
      return wrong.join("\\n");
    })()`);
    assert(wrong === "", `${name}, by finger:\n${wrong}`);
    if (more) await more(view);
  } finally {
    await view.cdp("Emulation.clearDeviceMetricsOverride");
    await view.cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
  }
}

/** An event of the week held by a finger, then dragged down an hour: the doc has it an hour later. */
async function dragsByFinger(view: Bun.WebView, thing: string, starts: string) {
  const all = () =>
    view.evaluate<string>(
      `[...document.querySelectorAll("${thing}")].map((el) => el.getAttribute("data-${starts}")).join()`,
    );
  const [x, y] = await waitFor(
    () =>
      view.evaluate<[number, number] | null>(`(() => {
        const el = [...(document.querySelector("week-and-month")?.shadowRoot?.querySelectorAll('[part~="col"] [data-key]') ?? [])]
          .find((el) => el.getBoundingClientRect().width > 0);
        el?.scrollIntoView({ block: "center", inline: "center" });
        const box = el?.getBoundingClientRect();
        return box ? [box.x + box.width / 2, box.y + 12] : null;
      })()`),
    `a week with an ${thing}`,
  );
  const was = await all();
  const touch = (type: string, at: number[][]) =>
    view.cdp("Input.dispatchTouchEvent", { type, touchPoints: at.map(([x, y]) => ({ x, y })) });
  await touch("touchStart", [[x, y]]);
  await Bun.sleep(450);
  for (let i = 1; i <= 10; i++) {
    await touch("touchMove", [[x, y + 8.4 * i]]);
    await Bun.sleep(20);
  }
  await touch("touchEnd", []);
  await waitFor(async () => (await all()) !== was, `an ${thing} dragged by a finger`, 3_000);
}

type Started<T> = T | Promise<T>;
async function smokeApp(
  view: Bun.WebView,
  consoleErrors: string[],
  name: string,
  start: () => Started<{ server: { port?: number; stop: (close?: boolean) => void }; db: { close: () => void } }>,
  extra?: (view: Bun.WebView) => Promise<void>,
  finger?: (view: Bun.WebView) => Promise<void>,
) {
  const started = await start();
  const origin = `http://localhost:${started.server.port}`;
  try {
    consoleErrors.length = 0;
    await view.navigate(`${origin}/in/foo`);
    await view.resize(1280, 800);
    await installPageErrorHooks(view);
    await waitFor(
      async () => Boolean(await view.evaluate(`Boolean(document.querySelector("catboat-doc:state(in)"))`)),
      `${name} :state(in)`,
    );
    await Bun.sleep(100);

    for (const [label, w, h] of [
      ["desktop", 1280, 800],
      ["phone", 375, 812],
    ] as const) {
      await view.resize(w, h);
      await Bun.sleep(50);
      const layout = await view.evaluate<{ sw: number; iw: number }>(`({
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
      })`);
      assert(
        layout.sw <= layout.iw + 1,
        `${name} (${label} ${w}×${h}) overflowed horizontally: scrollWidth=${layout.sw} > innerWidth=${layout.iw}`,
      );
    }

    await view.resize(1280, 800);
    if (extra) await extra(view);
    if (CHROME) await byFinger(view, name, finger);

    const { errors, badHttp } = await collectFailures(view, origin, consoleErrors, false);
    assert(errors.length === 0, `${name} had browser errors:\n${errors.join("\n")}`);
    assert(badHttp.length === 0, `${name} had same-origin HTTP failures:\n${badHttp.join("\n")}`);
    console.log(`  ✓ ${name} (desktop 1280×800 & phone 375×812, :state(in), 0 errors)`);
  } finally {
    started.server.stop(true);
    started.db.close();
  }
}

/** A member's link as a QR code: whole and in sight on a phone, closed by its button; and gone once the server is, when no button in
 * the doc can be pressed. */
async function testMemberQr(view: Bun.WebView) {
  const { server, db } = lists(":memory:", 0, "foo");
  const row = `document.querySelector("a-member").shadowRoot`;
  const isOpen = async () => Boolean(await view.evaluate(`${row}.querySelector("[part=qr-dialog]").open`));
  try {
    await view.navigate(`http://localhost:${server.port}/in/foo`);
    await view.resize(320, 640);
    await waitFor(
      async () =>
        Boolean(
          await view.evaluate(
            `Boolean(document.querySelector("catboat-doc:state(in)") && ${row}.querySelector("[part=words]").textContent)`,
          ),
        ),
      "a member's row",
    );
    await view.evaluate(`document.querySelector("the-members").shadowRoot.querySelector("[popover]")?.showPopover()`);
    const show = () => view.evaluate(`${row}.querySelector('[part~="qr"]').click()`);
    await show();
    const { code, dialog, wide } = await view.evaluate<Record<"code" | "dialog", DOMRect> & { wide: number }>(`({
      code: ${row}.querySelector("[part=qr-code] svg").getBoundingClientRect().toJSON(),
      dialog: ${row}.querySelector("[part=qr-dialog]").getBoundingClientRect().toJSON(),
      wide: innerWidth,
    })`);
    assert(code.width >= 200 && Math.abs(code.width - code.height) < 1, `The QR code is ${code.width}×${code.height}`);
    assert(dialog.left >= 0 && dialog.right <= wide, `The QR code's dialog is from ${dialog.left} to ${dialog.right}`);
    await view.evaluate(`${row}.querySelector("[part=qr-dialog] button").click()`);
    assert(!(await isOpen()), "Close leaves the QR code open");
    await show();
    assert(await isOpen(), "The QR code opens again");
    await server.stop(true);
    await waitFor(async () => !(await isOpen()), "the QR code closed as the server went");
    console.log("  ✓ a member's QR code (320×640, closed by its button, and as the server goes)");
  } finally {
    await server.stop(true);
    db.close();
  }
}

/** A thing that somebody was given twice, by name and through a team, is on their page once, and goes as the second is taken
 * back. */
async function testGivenTwice(view: Bun.WebView) {
  const { server, db, s } = lists(":memory:", 0, "foo");
  db.run(`create table task (id integer primary key, title text);
    create table direct (task integer);
    create table team (task integer);
    insert into task values (1, 'budget'), (2, 'other');`);
  const from = (grant: string) =>
    `select a.who, 'given', 'a-task', t.id, json_object('title', t.title) from asks a, task t join ${grant} g on g.task = t.id`;
  db.run(`create view doc_given (who, doc, kind, key, fields) as ${from("direct")} union all ${from("team")}`);
  const shown = () =>
    view.evaluate<string>(`[...document.querySelectorAll("a-task")].map((el) => el.dataset.title).join()`);
  try {
    for (const grants of [
      ["direct", "team"],
      ["team", "direct"],
    ]) {
      db.run(`update task set title = 'other' where id = 2; delete from direct; delete from team;
        insert into direct values (2), (1);
        insert into team values (1);`);
      await s.changed();
      await view.navigate(`http://localhost:${server.port}/in/foo`);
      await waitFor(() => view.evaluate(`Boolean(document.querySelector("catboat-doc:state(in)"))`), "lists' page");
      await view.evaluate(`document.body.insertAdjacentHTML("beforeend", '<catboat-doc doc="given"></catboat-doc>')`);
      await waitFor(async () => (await shown()) === "other,budget", "each task once");
      for (const [i, grant] of grants.entries()) {
        db.run(`delete from ${grant} where task = 1`);
        await s.changed();
        // told after it, so what was told of the first is there by then
        db.run(`update task set title = 'other ${i}' where id = 2`);
        await s.changed();
        const left = i ? `other ${i}` : `other ${i},budget`;
        await waitFor(
          async () => (await shown()).includes(`other ${i}`),
          `a task changed after ${grant} was taken back`,
        );
        assert((await shown()) === left, `with ${grant} taken back the page has ${await shown()}, not ${left}`);
      }
    }
    console.log("  ✓ a thing given twice, on the page once, and gone as the second is taken back");
  } finally {
    await server.stop(true);
    db.close();
  }
}

/** What a person does with a page, and how it is known to be done, on their page and on another that is open. */
type Use = {
  /** The page it is done on. */
  at: string;
  uses?: (view: Bun.WebView) => Promise<unknown>;
  /** What each page then has: an expression, true once it does. */
  sees: string;
  /** What is done is the page's own, and isn't kept. */
  alone?: true;
};

const has = (selector: string) => `Boolean(document.querySelector(${JSON.stringify(selector)}))`;
const thing = (name: string) => `document.querySelector(${JSON.stringify(name)})`;
const inside = (name: string, part: string) =>
  `${thing(name)}?.shadowRoot?.querySelector('[part~="${part}"], #${part}')`;

/** Press what an expression finds, in its middle, as a pointer does, once it is there, enabled and still. */
async function presses(view: Bun.WebView, element: string) {
  let was = "";
  const at = await waitFor(async () => {
    const now = await view.evaluate<[number, number] | null>(`(() => {
      const el = ${element};
      if (!el?.checkVisibility() || el.disabled) return null;
      el.scrollIntoView({ block: "center" });
      const box = el.getBoundingClientRect();
      return [box.x + box.width / 2, box.y + box.height / 2];
    })()`);
    const still = String(now) === was;
    was = String(now);
    return still ? now : null;
  }, `${element} to press`);
  await view.click(...at);
}

/** Type in a field, and press Enter. */
const types = (selector: string, words: string) => async (view: Bun.WebView) => {
  await presses(view, thing(selector));
  await view.type(words);
  await view.press("Enter");
};

/** Fill a form's fields and send it: a date is typed differently in each browser. */
const sends = (view: Bun.WebView, form: string, fields: Record<string, string>) =>
  view.evaluate(`(() => {
    const form = ${form};
    for (const [name, value] of Object.entries(${JSON.stringify(fields)}))
      form.querySelector('[name="' + name + '"], [part~="' + name + '"]').value = value;
    form.requestSubmit();
  })()`);

/** Each example, started by its own `main.ts`. */
const EXAMPLES: Record<string, Use> = {
  lists: { at: "/", uses: types("#new-list input", "Milk"), sees: has('a-list[data-name="Milk"]') },
  cafe: { at: "/", uses: types("#open-order input", "Table 1"), sees: has('an-order[data-label="Table 1"]') },
  northwind: {
    at: "/#/suppliers",
    uses: (v) => addsInDialog(v, "#new", "#new-supplier", "Blueshed", 'a-supplier[data-name="Blueshed"]'),
    sees: has('a-supplier[data-name="Blueshed"]'),
  },
  japan: {
    at: "/",
    uses: (v) => addsInDialog(v, "#new-deck", "#new-deck-dialog", "Day in Nara", 'a-deck[data-name="Day in Nara"]'),
    sees: has('a-deck[data-name="Day in Nara"]'),
  },
  calendar: {
    at: "/",
    uses: (v) => addsInDialog(v, "#new-event-btn", "#new-event-dialog", "Tea", 'an-event[data-title="Tea"]'),
    sees: has('an-event[data-title="Tea"]'),
  },
};

/** Each assembly in `examples/assemblies/`. */
const ASSEMBLIES: Record<string, Use> = {
  tasks: { at: "/", uses: types("#new-task", "Supper"), sees: has('a-task[data-name="Supper"]') },
  board: { at: "/board", uses: (v) => presses(v, inside("my-score", "more")), sees: has('a-player[data-points="1"]') },
  poll: { at: "/poll", uses: types("#new-poll", "Soup?"), sees: has('a-poll[data-question="Soup?"]') },
  chat: { at: "/chat", uses: types("#new-room", "Kitchen"), sees: has('a-room[data-name="Kitchen"]') },
  inbox: {
    at: "/inbox",
    uses: async (v) => {
      const me = await v.evaluate<string>(`document.querySelector('a-member[data-me="1"]').dataset.name`);
      await presses(v, thing("#to"));
      await v.type(me);
      await types("#text", "Supper is at eight")(v);
    },
    sees: has('a-letter[data-text="Supper is at eight"]'),
  },
  bookings: {
    at: "/bookings",
    uses: async (v) => {
      await types("#new-space", "Hall")(v);
      await presses(v, inside("a-space", "open"));
      await waitFor(() => v.evaluate(has("#here > the-space")), "the space opened");
      await sends(v, thing("#book"), { starts: "2027-01-04T09:00", ends: "2027-01-04T10:00" });
    },
    sees: has('a-space[data-name="Hall"][data-bookings="1"]'),
  },
  reminders: {
    at: "/reminders",
    uses: (v) => sends(v, thing("#remind"), { text: "Bread", due: "2027-01-04T09:00" }),
    sees: has('a-reminder[data-text="Bread"]'),
  },
  search: { at: "/search", uses: types("#new-note", "Buy bread"), sees: has('the-search[data-notes="1"]') },
  clock: { at: "/clock", sees: `Boolean(document.querySelector("a-clock")?.shadowRoot.querySelector("svg"))` },
  headcount: {
    at: "/headcount",
    uses: async (v) => {
      await presses(v, thing("#set-up"));
      await presses(v, inside("the-needs", "add"));
      await waitFor(() => v.evaluate(`!${thing("#bring")}.hidden && !${thing("#total")}.hidden`), "both cells set up");
      await presses(v, inside("the-needs", "close"));
      await presses(v, thing("#more"));
    },
    sees: `${thing("#sum")}?.textContent === "1"`,
  },
  // its wind is asked of a public address once its needs are set up, so here they aren't
  harbour: { at: "/harbour", uses: (v) => presses(v, thing("#aboard")), sees: has('a-sailor[data-aboard="1"]') },
  dungeon: {
    at: "/dungeon",
    uses: (v) => presses(v, inside("my-hero", "calling")),
    sees: has('a-piece[data-mine="1"]'),
  },
  desktop: {
    at: "/",
    uses: async (v) => {
      await presses(v, thing("home-page textarea"));
      await v.type("one two three");
    },
    sees: `${thing("home-page textarea")}?.value === "one two three"`,
    alone: true,
  },
  words: {
    at: "/",
    uses: async (v) => {
      await presses(v, thing("home-page textarea"));
      await v.type("one two three");
      await presses(v, thing("home-page button"));
    },
    sees: `${thing("home-page output")}?.value === "3"`,
    alone: true,
  },
  due: {
    at: "/",
    uses: async (v) => {
      await types('home-page [name="words"]', "Sweep the yard")(v);
      await waitFor(() => v.evaluate(`Boolean(${inside("a-job", "day")})`), "a job");
      await sends(v, inside("a-job", "day"), { due: "2027-01-04" });
    },
    sees: has('a-job[data-due="2027-01-04"]'),
  },
};
/** An app has one page at `/`, so those go into a Blank of their own: what is there first, and each that then goes in. */
const BLANKS = [
  { first: "lists", then: Object.keys(ASSEMBLIES).filter((name) => !["desktop", "words", "due"].includes(name)) },
  { first: "", then: ["desktop", "words"] },
  { first: "jobs", then: ["due"] },
];

/** The Jobs app that `due` goes into, as an agent is given it. */
const JOBS = `${import.meta.dir}/../../src/assemblies/assemblies.md`;

/** An app run by its `main.ts` as a person runs it, `use`d, and stopped. It says where it is, and nothing else. */
async function run(name: string, env: Record<string, string>, use: (link: string, door: string) => Promise<void>) {
  const app = Bun.spawn([process.execPath, `${import.meta.dir}/../../examples/${name}/main.ts`], {
    env: { ...process.env, PORT: "0", ROOT_TOKEN: "foo", ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const log = new Response(app.stderr).text();
  let said = "";
  const told = (async () => {
    for await (const words of app.stdout.pipeThrough(new TextDecoderStream())) said += words;
  })();
  try {
    const lines = name === "blank" ? 2 : 1;
    const at = await waitFor(
      async () => (said.split("\n").length > lines ? said.split("\n") : null),
      `${name}'s start`,
    );
    await use(at[0]!, at[1]!);
  } finally {
    app.kill();
    await Promise.all([app.exited, told]);
  }
  const more =
    (await log) +
    said
      .split("\n")
      .slice(name === "blank" ? 2 : 1)
      .join("\n");
  assert(more === "", `${name}'s server said:\n${more}`);
}

/** A second page open beside the first, and what each says is wrong. */
type Pages = { view: Bun.WebView; errors: string[] }[];

/** Used on one page, and seen there and on the other. */
async function used(pages: Pages, link: string, name: string, { at, uses, sees, alone }: Use) {
  const [mine] = pages;
  const open = alone ? [mine!] : pages;
  const { origin } = new URL(link);
  for (const { view, errors } of open) {
    await view.navigate(link);
    errors.length = 0;
    // a link signs in, and goes to `/`: then to the page, loaded afresh
    await view.navigate("about:blank");
    await view.navigate(origin + at);
    await installPageErrorHooks(view);
    await waitFor(() => view.evaluate(has("catboat-doc:state(in)")), `${name}'s page open`);
  }
  await uses?.(mine!.view);
  for (const [n, { view, errors }] of open.entries()) {
    await waitFor(() => view.evaluate(sees), `${name} used, on page ${n + 1}`);
    const wrong = await collectFailures(view, origin, errors);
    assert(!wrong.errors.length && !wrong.badHttp.length, `${name}, on page ${n + 1}: ${Bun.inspect(wrong)}`);
  }
}

/** An assembly brought in as a person does: seen in Preview, where it runs, and approved there. */
async function approved({ view, errors }: Pages[number], link: string, name: string, at = "/") {
  await view.navigate(link);
  errors.length = 0;
  await installPageErrorHooks(view);
  const row = "#assemblies > an-assembly";
  await waitFor(() => view.evaluate(`${thing(row)}?.dataset.fails === "0"`), `${name} tried`);
  await presses(view, thing("#assemblies-btn"));
  await presses(view, inside(row, "try"));
  await waitFor(async () => {
    const said = await view.evaluate<string>(`${inside(row, "ran")}?.textContent ?? ""`);
    assert(said.startsWith("It runs on the page"), `it says "${said}"`);
    return true;
  }, `${name} in Preview`);
  const wrong = await collectFailures(view, new URL(link).origin, errors);
  assert(!wrong.errors.length && !wrong.badHttp.length, `${name}, in Preview: ${Bun.inspect(wrong)}`);
  await presses(view, `${thing(row)}?.shadowRoot.querySelector('[part="trying"] [part~="approve"]')`);
  // approved, Preview goes to the page it showed
  const there = `location.pathname === "${at}" && document.readyState === "complete" && ${has("catboat-doc:state(in)")}`;
  await waitFor(() => view.evaluate(`${there} && !${has(row)}`), `${name} approved`);
}

/** Every example, and every assembly on SQLite and on PostgreSQL: all but those whose SQL is SQLite's alone. */
async function testEveryExampleAndAssembly(pages: Pages, dir: string, postgres?: string) {
  const folders = `${import.meta.dir}/../../examples/assemblies`;
  const names = [...new Bun.Glob("*/*.md").scanSync(folders)].map((file) => dirname(file));
  assert(names.sort().join() === Object.keys(ASSEMBLIES).sort().join(), `each assembly is used: ${names.join()}`);
  for (const [name, use] of Object.entries(EXAMPLES)) {
    const env = { [name.toUpperCase()]: `${dir}/every-${name}.sqlite`, FILES: `${dir}/every-${name}` };
    await run(name, env, (link) => used(pages, link, name, use));
  }
  console.log(`  ✓ each example by its main.ts, a change seen on a second page (${Object.keys(EXAMPLES).join(", ")})`);

  const bringIn = (env: Record<string, string>, first: string, then: string[]) =>
    run("blank", { FILES: `${dir}/every-blank`, ...env }, async (link, door) => {
      if (first === "lists") await writeLists(door);
      if (first === "jobs") await propose(door, { says: "Jobs.", code: shown(await Bun.file(JOBS).text()) });
      if (first) await approved(pages[0]!, link, first);
      for (const name of then) {
        await writeFolder(door, `${folders}/${name}`);
        await approved(pages[0]!, link, name, ASSEMBLIES[name]!.at);
        await used(pages, link, name, ASSEMBLIES[name]!);
      }
    });
  for (const [n, { first, then }] of BLANKS.entries())
    await bringIn({ BLANK: `${dir}/every-blank-${n}.sqlite` }, first, then);
  console.log(`  ✓ each assembly approved in Preview, and used (${names.join(", ")})`);
  if (!postgres) return;
  const sqlite = (name: string) =>
    !existsSync(`${folders}/${name}/postgres`) && [...new Bun.Glob("*.sql").scanSync(`${folders}/${name}`)].length > 0;
  const both = names.filter((name) => !sqlite(name));
  await inSchema(postgres, (POSTGRES_SCHEMA, POSTGRES_TRIAL_URL) =>
    bringIn({ BLANK: "", POSTGRES_URL: postgres, POSTGRES_SCHEMA, POSTGRES_TRIAL_URL }, "", both),
  );
  console.log(`  ✓ each assembly that runs on PostgreSQL, approved and used there (${both.join(", ")})`);
}

async function main() {
  const t0 = performance.now();
  const dir = mkdtempSync(`${tmpdir()}/catboat-browser-smoke-`);
  const chromePath = process.env.CHROME_PATH || process.env.BUN_CHROME_PATH || undefined;
  const backend: "webkit" | "chrome" | { type: "chrome"; path?: string; argv?: string[] } | undefined =
    process.env.WEBVIEW_BACKEND === "webkit"
      ? "webkit"
      : CHROME
        ? {
            type: "chrome",
            ...(chromePath ? { path: chromePath } : {}),
            ...(process.platform === "linux" ? { argv: ["--no-sandbox", "--disable-dev-shm-usage"] } : {}),
          }
        : undefined;
  const opened = (errors: string[]) =>
    new Bun.WebView({
      width: 1280,
      height: 800,
      dataStore: "ephemeral",
      ...(backend ? { backend } : {}),
      console: (type, ...args) => {
        if (type !== "error") return;
        const text = args
          .map((a) => (typeof a === "string" ? a : ((a as { description?: string })?.description ?? JSON.stringify(a))))
          .join(" ");
        errors.push(`console.error: ${text}`);
      },
    });
  const consoleErrors: string[] = [];
  const view = opened(consoleErrors);
  try {
    const label = backend ? (typeof backend === "string" ? backend : "chrome") : "webkit (macOS WKWebView)";
    console.log(`Running Bun.WebView smoke suite [${label}]...`);
    await hearFromTheStart(view);

    await testBlankPreviewAndPopover(view, consoleErrors, dir);
    await testPreviewGoesNowhere(view, dir);
    await testPreviewAgainAndMoved(view, dir);
    await testPreviewSettlesLate(view, dir);
    await testMemberQr(view);
    await testGivenTwice(view);
    const postgres = process.env.POSTGRES_URL?.trim();
    if (postgres)
      await inSchema(postgres, (name, trialUrl) =>
        testPreviewOnPostgres(view, consoleErrors, dir, postgres, name, trialUrl),
      );
    else console.log("  - blank preview on PostgreSQL not tried: no POSTGRES_URL");

    await smokeApp(
      view,
      consoleErrors,
      "lists",
      () => lists(":memory:", 0, "foo", "", folder(`${dir}/lists`)),
      async (v) => {
        await v.evaluate(`(() => {
          const input = document.querySelector("#new-list input");
          input.value = "Phone check";
          input.form.requestSubmit();
        })()`);
        await waitFor(
          async () => Boolean(await v.evaluate(`Boolean(document.querySelector("#lists a-list"))`)),
          "lists a-list created",
        );
        await v.evaluate(`location.hash = "#/list/1"`);
        await waitFor(
          async () => Boolean(await v.evaluate(`Boolean(document.querySelector('main catboat-doc[doc="list/1"]'))`)),
          "lists detail doc open",
        );
        await v.resize(375, 812);
        await Bun.sleep(50);
        const state = await v.evaluate<{ nav: string; main: string; sw: number; iw: number }>(`({
          nav: getComputedStyle(document.querySelector("nav")).display,
          main: getComputedStyle(document.querySelector("main")).display,
          sw: document.documentElement.scrollWidth,
          iw: window.innerWidth,
        })`);
        assert(state.nav === "none", `lists (phone 375×812) <nav> should step aside when open, got ${state.nav}`);
        assert(state.main === "flex", `lists (phone 375×812) <main> should be flex when open, got ${state.main}`);
        assert(
          state.sw <= state.iw + 1,
          `lists (phone 375×812 open) overflowed horizontally: scrollWidth=${state.sw} > innerWidth=${state.iw}`,
        );
        // Verify <the-undo> causes no vertical jump on phone and stays uncovered by #no on refusal (Finding 11, 18).
        await waitFor(
          async () => Boolean(await v.evaluate(`Boolean(document.querySelector("main the-list"))`)),
          "lists the-list rendered",
        );
        const beforeTop = Number(
          await v.evaluate(`document.querySelector("main the-list").getBoundingClientRect().top`),
        );
        await v.evaluate(`(() => {
          const input = document.querySelector("#new-item input");
          input.value = "Milk";
          input.form.requestSubmit();
        })()`);
        await waitFor(
          async () =>
            Boolean(
              await v.evaluate(
                `Boolean(document.querySelector("#undo > the-undo")) && Boolean(document.querySelector("main an-item"))`,
              ),
            ),
          "lists the-undo and item rendered",
        );
        const afterTop = Number(
          await v.evaluate(`document.querySelector("main the-list").getBoundingClientRect().top`),
        );
        assert(
          Math.abs(afterTop - beforeTop) <= 1,
          `lists (phone 375×812) shifted vertically when <the-undo> appeared: ${beforeTop} -> ${afterTop}`,
        );
        await v.evaluate(`document.getElementById("list").write("an-item", null, { text: " " })`);
        await waitFor(
          async () => Boolean(await v.evaluate(`document.getElementById("no").textContent.trim().length > 0`)),
          "lists refusal shown in #no",
        );
        const uncovered = Boolean(
          await v.evaluate(`(() => {
            const el = document.querySelector("#undo > the-undo");
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return hit === el || el.contains(hit);
          })()`),
        );
        assert(uncovered, "lists (phone 375×812) #no covered <the-undo>");
        await v.evaluate(
          `document.querySelector("#undo > the-undo").shadowRoot.querySelector('[part="undo"]').click()`,
        );
        await waitFor(
          async () => Boolean(await v.evaluate(`document.querySelector("main an-item") === null`)),
          "lists item undone via button",
        );
      },
    );
    await smokeApp(
      view,
      consoleErrors,
      "cafe",
      () => cafe(":memory:", 0, "foo", ""),
      async (v) => {
        await v.evaluate(`(() => {
          const input = document.querySelector("#open-order input");
          input.value = "Table 1";
          input.form.requestSubmit();
        })()`);
        await waitFor(
          async () => Boolean(await v.evaluate(`Boolean(document.querySelector("#orders an-order"))`)),
          "cafe an-order created",
        );
        await v.evaluate(`location.hash = "#/order/1"`);
        await waitFor(
          async () => Boolean(await v.evaluate(`Boolean(document.querySelector('#order[doc^="order/"]'))`)),
          "cafe order detail open",
        );
        await v.resize(375, 812);
        await Bun.sleep(50);
        const state = await v.evaluate<{ kitchen: number; menu: string; nav: string; sw: number; iw: number }>(`({
          kitchen: document.getElementById("kitchen-pane").getClientRects().length,
          menu: getComputedStyle(document.getElementById("menu")).display,
          nav: getComputedStyle(document.querySelector("nav")).display,
          sw: document.documentElement.scrollWidth,
          iw: window.innerWidth,
        })`);
        assert(
          state.kitchen === 0,
          `cafe (phone 375×812) #kitchen-pane should step aside when order open, got ${state.kitchen} boxes`,
        );
        assert(
          state.menu === "grid",
          `cafe (phone 375×812) #menu should be grid picker when order open, got ${state.menu}`,
        );
        assert(state.nav === "none", `cafe (phone 375×812) <nav> should step aside when order open, got ${state.nav}`);
        assert(
          state.sw <= state.iw + 1,
          `cafe (phone 375×812 open) overflowed horizontally: scrollWidth=${state.sw} > innerWidth=${state.iw}`,
        );
      },
    );
    await smokeApp(view, consoleErrors, "northwind", () => northwind(":memory:", 0, "foo", ""));
    await smokeApp(
      view,
      consoleErrors,
      "japan",
      () => japan(":memory:", 0, "foo", "", folder(`${dir}/japan`)),
      async (v) => {
        for (const [label, w, h] of [
          ["desktop", 1280, 800],
          ["phone", 375, 812],
        ] as const) {
          await v.resize(w, h);
          await Bun.sleep(50);
          const nav = await v.evaluate<{ display: string | null; sw: number; iw: number }>(`(() => {
            const el = document.querySelector("nav");
            return {
              display: el ? getComputedStyle(el).display : null,
              sw: document.documentElement.scrollWidth,
              iw: window.innerWidth,
            };
          })()`);
          assert(nav.display && nav.display !== "none", `japan (${label} ${w}×${h}) <nav> should be visible`);
          assert(
            nav.sw <= nav.iw + 1,
            `japan (${label} ${w}×${h}) overflowed horizontally: scrollWidth=${nav.sw} > innerWidth=${nav.iw}`,
          );
        }
        await v.resize(1280, 800);
        await addsInDialog(v, "#new-deck", "#new-deck-dialog", "Day in Nara", 'a-deck[data-name="Day in Nara"]');
        await v.evaluate(`location.hash = "#/deck/1"`);
        const card = `document.querySelector("#here > a-card")`;
        await waitFor(async () => Boolean(await v.evaluate(`Boolean(${card}?.shadowRoot)`)), "japan's deck rendered");
        await addsInDialog(v, "#new-stop", "#new-stop-dialog", "Tea", 'a-card[data-name="Tea"]');
        await v.evaluate(`${card}.shadowRoot.querySelector('[part~="toggle-edit"]').click()`);
        await savesWhatIsTyped(v, "#here > a-card", "f-notes", "notes", "save");
        // its pocket page comes with its cards in it: they are on its map from the start
        await v.evaluate(`location.href = document.querySelector("the-deck").dataset.path`);
        const pins = `document.querySelector("japan-map")?.shadowRoot?.querySelectorAll('[part~="pin"]').length`;
        await waitFor(async () => Boolean(await v.evaluate(pins)), "the pocket map's pins");
      },
      async (v) => {
        await v.evaluate(`location.href = "/#/calendar"`);
        await dragsByFinger(v, "a-plan", "start");
      },
    );
    await smokeApp(
      view,
      consoleErrors,
      "calendar",
      () => calendar(":memory:", 0, "foo", ""),
      async (v) => {
        for (const width of [1280, 375]) {
          await v.resize(width, 812);
          await v.evaluate(`(() => {
            const doc = document.getElementById("win");
            const add = doc.add.bind(doc);
            window.finishEarlierAdd = null;
            doc.add = async (...args) => {
              doc.add = add;
              const no = await add(...args);
              return new Promise((resolve) => { window.finishEarlierAdd = () => resolve(no); });
            };
          })()`);
          await v.click("#new-event-btn");
          await v.type(`Earlier event ${width}`);
          await v.press("Enter");
          await waitFor(
            () => v.evaluate(`typeof window.finishEarlierAdd === "function"`),
            "the earlier event to be stored, with its answer waiting",
          );
          await v.press("Escape");
          await waitFor(
            () => v.evaluate(`!document.getElementById("new-event-dialog").open`),
            "the earlier dialog to close",
          );
          await v.click("#new-event-btn");
          await v.type(`Next event ${width}`);
          await v.evaluate(`window.finishEarlierAdd()`);
          const draft = await v.evaluate<{ open: boolean; title: string }>(`({
            open: document.getElementById("new-event-dialog").open,
            title: document.querySelector('#add-event [name="title"]').value,
          })`);
          assert(
            draft.open && draft.title === `Next event ${width}`,
            `a late add erased the next event at ${width}px: ${JSON.stringify(draft)}`,
          );
          await v.click('#new-event-dialog button[form="add-event"]');
          await waitFor(
            () =>
              v.evaluate(`!document.getElementById("new-event-dialog").open &&
                Boolean(document.querySelector('an-event[data-title="Earlier event ${width}"]')) &&
                Boolean(document.querySelector('an-event[data-title="Next event ${width}"]'))`),
            "both events stored and the next dialog closed by its own answer",
          );
        }
        await addsInDialog(v, "#new-event-btn", "#new-event-dialog", "Tea", 'an-event[data-title="Tea"]');

        const checkView = async (stage: string) => {
          for (const [label, w, h] of [
            ["desktop", 1280, 800],
            ["phone", 375, 812],
          ] as const) {
            await v.resize(w, h);
            await Bun.sleep(50);
            const state = await v.evaluate<{ navDisplay: string | null; sw: number; iw: number }>(`(() => {
              const nav = document.querySelector("nav");
              return {
                navDisplay: nav ? getComputedStyle(nav).display : null,
                sw: document.documentElement.scrollWidth,
                iw: window.innerWidth,
              };
            })()`);
            assert(
              state.navDisplay && state.navDisplay !== "none",
              `calendar ${stage} (${label} ${w}×${h}) <nav> should be visible`,
            );
            assert(
              state.sw <= state.iw + 1,
              `calendar ${stage} (${label} ${w}×${h}) overflowed horizontally: scrollWidth=${state.sw} > innerWidth=${state.iw}`,
            );
          }
        };

        await waitFor(
          async () => Boolean(await v.evaluate(`Boolean(document.querySelector("#win > the-window"))`)),
          "calendar the-window rendered",
        );
        for (const mode of ["month", "week", "agenda"] as const) {
          await v.evaluate(`document.querySelector('.tabs > [data-mode="${mode}"]').click()`);
          await waitFor(
            async () =>
              Boolean(
                await v.evaluate(`document.getElementById("window-pane").dataset.mode === ${JSON.stringify(mode)}`),
              ),
            `calendar mode ${mode}`,
          );
          await checkView(mode);
        }

        await v.evaluate(`location.hash = "#/event/1"`);
        await waitFor(
          async () => Boolean(await v.evaluate(`Boolean(document.querySelector("#ev > the-event"))`)),
          "calendar event detail rendered",
        );
        for (const [label, w, h] of [
          ["desktop", 1280, 800],
          ["phone", 375, 812],
        ] as const) {
          await v.resize(w, h);
          await Bun.sleep(50);
          const ev = await v.evaluate<{ hidden: boolean; display: string; sw: number; iw: number }>(`(() => {
            const p = document.getElementById("event-pane");
            return {
              hidden: p.hidden,
              display: getComputedStyle(p).display,
              sw: document.documentElement.scrollWidth,
              iw: window.innerWidth,
            };
          })()`);
          assert(!ev.hidden && ev.display !== "none", `calendar event pane (${label} ${w}×${h}) should be visible`);
          assert(
            ev.sw <= ev.iw + 1,
            `calendar event (${label} ${w}×${h}) overflowed horizontally: scrollWidth=${ev.sw} > innerWidth=${ev.iw}`,
          );
        }
        await savesWhatIsTyped(v, "#ev > the-event", "location", "location", "action");

        await v.evaluate(`location.hash = "#/calendars"`);
        await waitFor(
          async () => Boolean(await v.evaluate(`Boolean(document.querySelector("#cals > a-calendar"))`)),
          "calendar calendars pane rendered",
        );
        for (const [label, w, h] of [
          ["desktop", 1280, 800],
          ["phone", 375, 812],
        ] as const) {
          await v.resize(w, h);
          await Bun.sleep(50);
          const cals = await v.evaluate<{ hidden: boolean; display: string; sw: number; iw: number }>(`(() => {
            const p = document.getElementById("calendars-pane");
            return {
              hidden: p.hidden,
              display: getComputedStyle(p).display,
              sw: document.documentElement.scrollWidth,
              iw: window.innerWidth,
            };
          })()`);
          assert(
            !cals.hidden && cals.display !== "none",
            `calendar calendars pane (${label} ${w}×${h}) should be visible`,
          );
          assert(
            cals.sw <= cals.iw + 1,
            `calendar calendars (${label} ${w}×${h}) overflowed horizontally: scrollWidth=${cals.sw} > innerWidth=${cals.iw}`,
          );
        }
      },
      async (v) => {
        await v.evaluate(`document.querySelector('.tabs > [data-mode="week"]').click()`);
        await dragsByFinger(v, "an-event", "starts");
      },
    );
    // blank's store, written to as an agent of its member's would
    let writes: ReturnType<typeof blank>["s"] | undefined;
    await smokeApp(
      view,
      consoleErrors,
      "blank",
      async () => {
        const started = blank(":memory:", { port: 0, root: "foo", store: folder(`${dir}/blank`) });
        writes = started.s;
        // compute in use: a cell shown as a line, as the harbour's wind is
        await started.s.write(1, {
          doc: "cells",
          kind: "a-cell",
          fields: { name: "wind", json: "[12, 15, 9, 18]", type: "application/json; shows=line", shared: [] },
        });
        await started.s.write(1, {
          doc: "cells",
          kind: "a-cell",
          fields: { name: "sources/week", json: '{"kind":"cron","at":"0 9 * * 1","into":"~/week"}', shared: [] },
        });
        // code cells, run in their locked frame: one yields, one asks the network (which it can't reach), one never ends
        const origin = `http://localhost:${started.server.port}`;
        for (const [name, code] of [
          ["code-wave", "for (let i = 0; i < 40; i++) yield Math.sin(i / 5);"],
          [
            "code-asks",
            `const x = new XMLHttpRequest(); x.open("GET", "${origin}/_catboat/thing.js", false); x.send(); yield x.status; yield 1;`,
          ],
          ["code-loops", "for (;;) {}"],
        ])
          await started.s.write(1, {
            doc: "cells",
            kind: "a-cell",
            fields: { name, json: JSON.stringify(code), type: "text/javascript; shows=line", shared: [] },
          });
        return started;
      },
      async (view) => {
        // one of each module: the page's doc element is the one an app's code imports by the import map, and no
        // panel is loaded until it is opened
        const first = await view.evaluate<{ one: boolean; loaded: (string | null)[] }>(`(async () => ({
          one: customElements.get("catboat-doc") === (await import("catboat/doc")).CatboatDoc,
          loaded: ["the-cells", "the-credentials", "the-needs"].map((n) => customElements.get(n) ? n : null),
        }))()`);
        assert(first.one, "blank's page holds a catboat-doc of its own beside the import map's");
        assert(
          first.loaded.every((n) => n === null),
          `blank loaded panels before they were opened: ${first.loaded.join()}`,
        );
        // each panel, opened from its button, loads and opens over the page, within it, its close button in sight
        for (const [button, id] of [
          ["compute-btn", "cells"],
          ["credentials-btn", "credentials"],
          ["needs-btn", "needs"],
        ] as const)
          for (const [label, w, h] of [
            ["desktop", 1280, 800],
            ["phone", 375, 812],
          ] as const) {
            await view.resize(w, h);
            await view.evaluate(`document.getElementById(${JSON.stringify(button)}).click()`);
            const drawn = await waitFor(
              () =>
                view.evaluate<{ left: number; right: number; iw: number; close: boolean } | null>(`(() => {
                  const panel = document.getElementById(${JSON.stringify(id)}).shadowRoot?.querySelector('[part~="panel"]');
                  if (!panel?.open) return null;
                  const r = panel.getBoundingClientRect();
                  const close = panel.querySelector("#close")?.getBoundingClientRect();
                  return { left: r.left, right: r.right, iw: innerWidth,
                    close: !!close && close.width > 0 && close.top >= 0 && close.bottom <= innerHeight };
                })()`),
              `blank's ${id} opened (${label})`,
            );
            assert(
              drawn.left >= -1 && drawn.right <= drawn.iw + 1,
              `blank's ${id} (${label} ${w}×${h}) stands outside the page: ${drawn.left}–${drawn.right} of ${drawn.iw}`,
            );
            assert(drawn.close, `blank's ${id} (${label} ${w}×${h}) has its close button out of sight`);
            // the line is drawn, in sight (one was once drawn with no height)
            if (id === "cells") {
              const line = await waitFor(
                () =>
                  view.evaluate<{ width: number; height: number } | null>(`(() => {
                    const svg = document.getElementById("cells").shadowRoot.querySelector("show-line svg");
                    const r = svg?.getBoundingClientRect();
                    return r && r.width > 0 ? { width: r.width, height: r.height } : null;
                  })()`),
                `blank's wind drawn as a line (${label})`,
              );
              assert(line.height > 0, `blank's wind line (${label} ${w}×${h}) is drawn with no height`);
              // code is run apart from the page: what it yields drawn, the network refused it, and an endless one ended
              const coded = await waitFor(
                () =>
                  view.evaluate<Record<string, string> | null>(`(() => {
                    const out = (n) => document.getElementById("cells").shadowRoot.querySelector('li[data-name="' + n + '"] output');
                    const said = Object.fromEntries(["code-wave", "code-asks", "code-loops"].map((n) => {
                      const o = out(n);
                      return [n, !o || o.textContent === "running…" ? "" : o.querySelector("show-line svg") ? "drawn" : "fails " + o.dataset.fails + ": " + o.textContent];
                    }));
                    return Object.values(said).every(Boolean) && !document.querySelector("iframe[title='a code cell, running']") ? said : null;
                  })()`),
                `blank's code cells run (${label})`,
              );
              assert(
                coded["code-wave"] === "drawn",
                `blank's code-wave (${label}) wasn't drawn: ${coded["code-wave"]}`,
              );
              assert(
                coded["code-asks"]!.startsWith("fails 1: ") && !coded["code-asks"]!.includes("longer"),
                `blank's code-asks (${label}) reached the network, or said nothing of it: ${coded["code-asks"]}`,
              );
              assert(
                coded["code-loops"] === "fails 1: it ran longer than 1 s",
                `blank's code-loops (${label}) wasn't ended: ${coded["code-loops"]}`,
              );
              // a cell is written in its type's own editor, made as a browser makes one (happy-dom lets an element
              // made with children by, and a browser doesn't)
              const editors = await view.evaluate<string[]>(`(() => {
                const thrown = [];
                const heard = (e) => thrown.push(e.message);
                addEventListener("error", heard);
                const root = document.getElementById("cells").shadowRoot;
                root.getElementById("add").click();
                const said = [...root.querySelectorAll("#as button")].map((b) => {
                  b.click();
                  const editor = root.querySelector("#writing").firstElementChild;
                  const field = editor?.querySelector("#what");
                  return b.dataset.as + ":" + (editor?.localName ?? "none") + ":" + (field?.localName ?? "none");
                });
                root.getElementById("edit-up").click();
                removeEventListener("error", heard);
                return [...said, ...thrown];
              })()`);
              assert(
                editors.join(" ") ===
                  "text:edit-text:textarea number:edit-number:input markdown:edit-markdown:textarea json:edit-json:textarea formula:edit-formula:textarea code:edit-code:textarea source:edit-source:select",
                `blank's editors (${label}) aren't each in place: ${editors.join(" ")}`,
              );
            }
            await view.evaluate(
              `document.getElementById(${JSON.stringify(id)}).shadowRoot.querySelector('[part~="panel"]').close()`,
            );
          }
        // a card turned over as an agent changes the ones above it: Save stays under the pointer, and the keys in the field
        const mine = `document.getElementById("cells").shadowRoot`;
        const save = `Math.round(${mine}.querySelector("#edit .does").getBoundingClientRect().top)`;
        for (const [name, json] of Object.entries({ a: "1", b: "2", z: "3" }))
          await writes!.write(1, { doc: "cells", kind: "a-cell", fields: { name, json, shared: [] } });
        await view.evaluate(`document.getElementById("compute-btn").click()`);
        await waitFor(() => view.evaluate(`!!${mine}.querySelector('[aria-label="Edit z"]')`), "the cells written");
        await view.evaluate(`(() => {
          ${mine}.querySelector('[aria-label="Edit z"]').click();
          ${mine}.querySelector("#edit .does").scrollIntoView({ block: "center" });
          ${mine}.querySelector("#what").focus({ preventScroll: true });
        })()`);
        // its turning over is over: where it stands is where it stays
        await waitFor(
          () =>
            view.evaluate(`${mine}.querySelector("#edit").getAnimations().every((a) => a.playState === "finished")`),
          "the card turned over",
        );
        const lines = `${mine}.querySelectorAll("show-line svg").length`;
        const [before, had] = await view.evaluate<[number, number]>(`[${save}, ${lines}]`);
        const drawn = { json: "[1,5,2,8]", type: "application/json; shows=line" };
        for (const key of ["a", "b"]) await writes!.write(1, { doc: "cells", kind: "a-cell", key, fields: drawn });
        await waitFor(() => view.evaluate(`${lines} === ${had + 2}`), "two lines drawn");
        const after = await view.evaluate<{ top: number; keys: string }>(
          `({ top: ${save}, keys: ${mine}.activeElement?.id ?? "nowhere" })`,
        );
        assert(
          Math.abs(after.top - before) <= 3 && after.keys === "what",
          `a card being changed moved from ${before} to ${after.top} as others changed, its keys in ${after.keys}`,
        );
        await view.evaluate(`${mine}.querySelector('[part~="panel"]').close()`);

        // one cell's card, placed alone: a source's, its words and its fields within a phone's page
        await view.resize(375, 812);
        await view.evaluate(`import("catboat/the-cell").then(() => {
          const card = Object.assign(document.createElement("the-cell"), { id: "alone" });
          card.setAttribute("name", "sources/week");
          document.body.append(card);
        })`);
        const alone = await waitFor(
          () =>
            view.evaluate<{ says: string; right: number; iw: number; asked: string } | null>(`(() => {
              const root = document.getElementById("alone")?.shadowRoot;
              const says = root?.querySelector("output")?.textContent;
              if (!says) return null;
              root.querySelector('[aria-label="Edit sources/week"]').click();
              const fields = [...root.querySelectorAll("edit-source [data-field]")].filter((f) => f.checkVisibility());
              return { says, iw: innerWidth, right: Math.max(...fields.map((f) => f.getBoundingClientRect().right)),
                asked: fields.map((f) => f.dataset.field + "=" + f.value).join(" ") };
            })()`),
          "a source's card, placed alone",
        );
        assert(
          alone.says === "sets the time at 0 9 * * 1, in UTC, into week" &&
            alone.asked === "kind=cron when=0 9 * * 1 unit=schedule into=week",
          `a source's card says ${alone.says}, and asks ${alone.asked}`,
        );
        assert(
          alone.right <= alone.iw,
          `a source's fields stand outside a phone's page: ${alone.right} of ${alone.iw}`,
        );
        await view.resize(1280, 800);
      },
    );

    const others: string[] = [];
    const other = opened(others);
    await hearFromTheStart(other);
    const pages = [
      { view, errors: consoleErrors },
      { view: other, errors: others },
    ];
    await testEveryExampleAndAssembly(pages, dir, postgres);

    const secs = ((performance.now() - t0) / 1000).toFixed(2);
    console.log(`All ${postgres ? 16 : 14} Bun.WebView smoke checks passed in ${secs}s.`);
  } finally {
    view.close();
    Bun.WebView.closeAll();
    rmSync(dir, { recursive: true, force: true });
  }
}

await main();
