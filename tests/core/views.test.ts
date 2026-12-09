// `lightsail/views`: views kept in the store. Their rules, on a store with no server; and the page's two
// elements (`a-view`, `a-draft`), in happy-dom with no document element behind them.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";

import { lightsail, type Who } from "lightsail";
import { members } from "lightsail/members";
import { views } from "lightsail/views";

import { enter, leave, part } from "../dom.ts";

const db = new Database(":memory:");
db.run(`pragma foreign_keys = on`);
const sql = `drop view if exists document;
  create view document (who, doc, kind, id, body) as select * from members union all select * from views;`;
members(db, views(sql), { root: "foo" });
const s = lightsail(db);
const read = (me: Who, doc: string) => {
  const things = s.open(me, doc);
  s.close(me, [doc]);
  return things.map((t) => ({ id: t.id, ...t.body }) as Record<string, any>);
};
const view = (name: string, code: string, says?: string) => ({
  doc: "views",
  kind: "a-view",
  body: { name, code, says },
});
const draft = (id: number, body: object | null) => ({ doc: "drafts", kind: "a-draft", id, body });
const no = (write: () => unknown) => {
  try {
    write();
  } catch (e) {
    return (e as Error).message;
  }
};
const AGENT = "agent/2";

test("a view written is a draft: its writer's alone, and says which agent wrote it", () => {
  s.write(1, { doc: "members", kind: "a-link", body: { name: "claude" } });
  s.write(1, { doc: "members", kind: "a-member", body: { name: "Sam" } });
  s.write(AGENT, view("page.html", "<p>hi</p>", "says hello"));
  expect(read(1, "views")).toEqual([{ id: "page.html", code: "<p>hi</p>", draft: 1 }]);
  expect(read(AGENT, "views")).toEqual(read(1, "views"));
  expect(read(2, "views")).toEqual([]);
  expect(read(2, "drafts")).toEqual([
    {
      id: 1,
      name: "page.html",
      by: "Root",
      via: "claude",
      says: "says hello",
      code: "<p>hi</p>",
      mine: 0,
      colour: 1,
      trying: null,
    },
  ]);
  // written again, by the person now, it is the same draft
  s.write(1, { doc: "views", kind: "a-view", id: "page.html", body: { code: "<p>hello</p>" } });
  expect(read(2, "drafts")).toMatchObject([{ id: 1, via: null, code: "<p>hello</p>", says: null }]);
  s.write(1, { doc: "views", kind: "a-view", id: "page.html", body: { says: "hello, said better" } });
  expect(read(1, "drafts")).toMatchObject([{ id: 1, says: "hello, said better", mine: 1, trying: 1 }]);
});

test("a view is named for what it is", () => {
  const named = "a view is named as page.html, lists.css or an-item.js";
  for (const name of ["Page.html", "page", ".js", "a b.css", "x.json", null])
    expect(no(() => s.write(1, view(name as string, "x")))).toBe(named);
});

test("another's draft is tried, and left; approving is a person's; what is everyone's, everyone has", () => {
  s.write(2, draft(1, { trying: 1 }));
  expect(read(2, "views")).toEqual([{ id: "page.html", code: "<p>hello</p>", draft: 1 }]);
  s.write(2, draft(1, { trying: null }));
  expect(read(2, "views")).toEqual([]);
  expect(no(() => s.write(AGENT, draft(1, { approved: 1 })))).toBe("approving is a person's");
  expect(no(() => s.write(2, draft(1, null)))).toBe("a draft is taken away by whoever wrote it");

  s.write(2, draft(1, { trying: 1 }));
  s.write(2, draft(1, { approved: 1 }));
  expect(read(1, "views")).toEqual([{ id: "page.html", code: "<p>hello</p>", draft: null }]);
  expect([read(2, "views"), read(1, "drafts")]).toEqual([read(1, "views"), []]);
  expect(db.query(`select by, approver, approved is not null a from view_code`).all()).toEqual([
    { by: 1, approver: 2, a: 1 },
  ]);
});

test("what a page is made of comes first, and what is run last", () => {
  for (const name of ["an-item.js", "lists.css", "a.js", "b.html"]) s.write(1, view(name, name));
  expect(read(1, "views").map((v) => v.id)).toEqual(["b.html", "page.html", "lists.css", "a.js", "an-item.js"]);
});

test("taken away: a draft of mine goes; one I tried is left; what is everyone's, by a draft that it goes", () => {
  s.write(1, { doc: "views", kind: "a-view", id: "a.js", body: null });
  expect(read(1, "drafts").map((d) => d.name)).toEqual(["an-item.js", "lists.css", "b.html"]);
  s.write(2, draft(3, { trying: 1 }));
  s.write(2, { doc: "views", kind: "a-view", id: "lists.css", body: null });
  expect([read(2, "views").map((v) => v.id), read(1, "drafts").length]).toEqual([["page.html"], 3]);
  // its writer takes a draft away, whoever is trying it
  s.write(2, draft(3, { trying: 1 }));
  s.write(1, draft(3, null));
  expect(read(2, "views").map((v) => v.id)).toEqual(["page.html"]);

  s.write(2, { doc: "views", kind: "a-view", id: "page.html", body: null });
  expect(read(2, "views")).toEqual([]);
  expect(read(1, "views").map((v) => v.id)).toEqual(["b.html", "page.html", "an-item.js"]);
  const gone = read(1, "drafts").find((d) => d.name === "page.html")!;
  expect(gone).toMatchObject({ by: "Sam", code: "" });
  s.write(1, draft(gone.id, { approved: 1 }));
  expect(read(1, "views").map((v) => v.id)).toEqual(["b.html", "an-item.js"]);
});

test("a member removed: their drafts go, and what they wrote that is everyone's stays", () => {
  s.write(2, view("sam.css", "p{}"));
  s.write(1, draft(read(1, "drafts").at(-1)!.id, { trying: 1 }));
  s.write(1, { doc: "members", kind: "a-member", id: 2, body: null });
  expect(read(1, "drafts").map((d) => d.name)).toEqual(["an-item.js", "b.html"]);
  expect(db.query(`select name, by, approver from view_code where approved is not null order by id`).all()).toEqual([
    { name: "page.html", by: 1, approver: null },
    { name: "page.html", by: null, approver: 1 },
  ]);
  // and a store is started again as it stands
  members(db, views(sql), { root: "foo" });
  expect(views.words).toContain("add_thing");
});

// The page's side.
let doc: HTMLElement;
const said: string[] = [];
const asked: unknown[] = [];
const put = (name: string, code: string) => {
  // as a document does: a thing is in it before it is told what it holds
  const v = doc.appendChild(document.createElement("a-view"));
  v.setAttribute("key", name);
  v.setAttribute("code", code);
  return v;
};

beforeAll(async () => {
  enter("http://localhost/");
  await import("lightsail/a-view");
  await import("lightsail/a-draft");
  document.body.innerHTML = `<lightsail-doc></lightsail-doc><footer></footer>`;
  doc = document.querySelector("lightsail-doc")!;
  addEventListener("no", (e) => said.push((e as CustomEvent).detail));
  addEventListener("write", (e) => asked.push((e as CustomEvent).detail));
});
afterAll(leave);

test("a view is drawn as its name says: into the page, as its look, or run", () => {
  const html = put("page.html", `<nav>one</nav> <main>two</main>`);
  expect(document.body.innerHTML.startsWith("<nav>one</nav> <main>two</main><lightsail-doc>")).toBe(true);
  // changed, what it made is made again; told the same, it isn't
  const nav = document.querySelector("nav");
  html.setAttribute("code", `<nav>one</nav> <main>two</main>`);
  expect(document.querySelector("nav")).toBe(nav);
  html.setAttribute("code", `<nav>three</nav>`);
  expect([document.querySelector("nav")!.textContent, document.querySelector("main")]).toEqual(["three", null]);

  const css = put("lists.css", `nav { color: red }`);
  expect(document.querySelector("style")!.textContent).toBe("nav { color: red }");
  css.setAttribute("code", `nav { color: blue }`);
  expect([...document.querySelectorAll("style")].map((s) => s.textContent)).toEqual(["nav { color: blue }"]);
  // gone, what it put in the page goes with it
  css.remove();
  html.remove();
  expect(document.body.innerHTML).toBe("<lightsail-doc></lightsail-doc><footer></footer>");
});

test("what is run is run once, with lightsail in reach; changed, the page is loaded again", () => {
  const reload = spyOn(location, "reload").mockImplementation(() => {});
  const js = put(
    "a-thing.js",
    `const { Thing, define, template } = lightsail;
     define("a-thing", class extends Thing { constructor() { super(template("<b part='words'>drawn</b>")); } });`,
  );
  const thing = doc.appendChild(document.createElement("a-thing"));
  expect(part(thing, "words").textContent).toBe("drawn");
  // told again (the document cleared, and filled), it isn't run again
  js.remove();
  put("a-thing.js", js.getAttribute("code")!);
  expect(reload).not.toHaveBeenCalled();
  doc.querySelector("a-view")!.setAttribute("code", `// another`);
  expect(reload).toHaveBeenCalledTimes(1);
  reload.mockRestore();

  // one that fails says so, under its name
  const error = spyOn(console, "error").mockImplementation(() => {});
  put("broken.js", `nothing.here()`);
  expect(said).toEqual(["broken.js: nothing is not defined"]);
  expect(error.mock.calls[0]![0]).toBe("broken.js");
  error.mockRestore();
});

test("a draft's row: whose it is, what it says, and what it asks", () => {
  document.body.innerHTML = `<a-draft key="4" name="an-item.js" by="Peter" via="claude" says="Ticks are green."
    code="1 + 1" mine="1"></a-draft><a-draft key="5" name="page.html" by="Sam" code="" trying="1"></a-draft>`;
  const [mine, sams] = [...document.querySelectorAll("a-draft")];
  const shown = (d: Element | undefined) =>
    ["words", "whose", "says", "code"].map((p) => part(d, p).textContent).concat(part(d, "try").ariaChecked!);
  expect(shown(mine)).toEqual(["an-item.js", "Peter, by claude", "Ticks are green.", "1 + 1", "false"]);
  expect(shown(sams)).toEqual(["page.html", "Sam", "What it is", "(it is taken away)", "true"]);
  part(mine, "try").click();
  part(sams, "try").click();
  part(sams, "approve").click();
  part(mine, "drop").click();
  expect(asked).toEqual([{ trying: 1 }, { trying: null }, { approved: 1 }, null]);
});
