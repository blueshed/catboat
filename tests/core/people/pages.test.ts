// A person's page, by their sign-in link: let in, refused, and closed once the link opens nothing; and what it is given filled.
import { expect, spyOn, test } from "bun:test";

import { catboat, type CatboatOptions } from "catboat";

import { friends, household, serve, storeAt } from "./household.ts";

test("no one is told nothing: a socket, a visit or the door without a link is refused", async () => {
  const { visit, page } = serve(household().s);
  // a socket is let in only to be told why not, in words (a browser can't tell a page why one was refused):
  // with no link, or with one that opens nothing (replaced, say, while its page was away)
  const told = {
    "": "You need your link to come in: ask whoever invited you for it.",
    nobody: "That link opens nothing.",
  };
  for (const [link, words] of Object.entries(told)) {
    const nobody = await page(link);
    expect([await nobody.closed, await nobody.why]).toEqual([4401, words]);
    expect(nobody.heard).toEqual([]);
  }
  expect(await visit("/in/nobody")).toBe(401);
  expect(await visit("/mcp/nobody", "POST")).toBe(404);
});

test("a visit by a link signs the browser in", async () => {
  const res = await fetch(`${serve(household().s).at}/in/foo`, { redirect: "manual" });
  expect(res.status).toBe(302);
  expect(res.headers.get("set-cookie")).toMatch(/^link=foo; .*HttpOnly/);
});

test("the way out signs the browser out, asked by this site's own page", async () => {
  const { at } = serve(household().s);
  const out = (method: string, headers: object = {}) =>
    fetch(`${at}/out`, { method, redirect: "manual", headers: { cookie: "link=foo", ...headers } });
  const res = await out("POST", { origin: at });
  expect([res.status, res.headers.get("location")]).toEqual([303, "/"]);
  // the browser is told to forget its link, which still opens what it did
  expect(res.headers.get("set-cookie")).toMatch(/^link=; .*(Max-Age=0|Expires=Thu, 01 Jan 1970)/);
  // it is done, not fetched: a link to it, or a picture of it on another site's page, signs nobody out
  const get = await out("GET");
  expect([get.status, get.headers.get("allow"), get.headers.get("set-cookie")]).toEqual([405, "POST", null]);
  const elsewhere = await out("POST", { origin: "https://elsewhere.example" });
  expect([elsewhere.status, elsewhere.headers.get("set-cookie")]).toEqual([403, null]);
});

test("a write by a link that no longer opens isn't made, on a store in this process too", async () => {
  const db = storeAt();
  db.run(`create table note (id integer primary key, text)`);
  const { s } = household(
    `create view doc_notes (who, doc, kind, key, fields) as
       select who, 'notes', 'a-note', note.id, json_object('text', text) from asks, note;
     create trigger note_add instead of insert on doc_notes begin insert into note (text) values (new.fields ->> 'text'); end;`,
    { db },
  );
  await s.write(1, { doc: "members", kind: "a-link", fields: { name: "claude" } });
  const link = db
    .query<{ id: number; token: string }, []>(`select id, token from catboat_link where label = 'claude'`)
    .get()!;
  const note = (text: string) =>
    s.write(`agent/${link.id}`, { doc: "notes", kind: "a-note", fields: { text } }, undefined, link.token);
  await note("kept");
  await s.write(1, { doc: "members", kind: "a-link", key: link.id, fields: null });
  await expect(note("not")).rejects.toThrow("revoked before write");
  expect(db.query(`select text from note`).all()).toEqual([{ text: "kept" }]);
  await s.drain();
});

test("a page still open is closed once its link opens nothing", async () => {
  const { db, visit, page, peter } = await friends();
  const invite = (name: string) => peter.say({ doc: "members", kind: "a-member", fields: { name } });
  // a link replaced: the page it opened is closed before it can hear the new one, though it sends nothing
  const lukes = await invite("Luke");
  const luke = await page(lukes.fields!.path.slice(4));
  await peter.next(); // Luke is here
  await luke.says({ open: "members" }, 2);
  const replaced = await peter.say({ doc: "members", kind: "a-member", key: lukes.key, fields: { replace: 1 } });
  expect(await luke.closed).toBe(4401);
  await peter.next(); // Luke has left
  expect(JSON.stringify(luke.heard)).not.toContain(replaced.fields!.path);
  expect(await visit(lukes.fields!.path)).toBe(401);

  // a link that goes by no write of anyone's: what its page sends next closes it, unwritten
  const mos = await invite("Mo");
  const mo = await page(mos.fields!.path.slice(4));
  db.run(`delete from catboat_link where member = ?`, [mos.key!]);
  mo.send({ doc: "members", kind: "a-member", fields: { name: "Mallory" } });
  expect(await mo.closed).toBe(4401);
  expect(db.query(`select name from member order by id`).all()).toEqual([
    { name: "Peter" },
    { name: "Sam" },
    { name: "Luke" },
    { name: "Mo" },
  ]);
});

test("a visit behind a proxy that ends TLS keeps its cookie to https", async () => {
  const { at } = serve(household().s);
  const res = await fetch(`${at}/in/foo`, { redirect: "manual", headers: { "x-forwarded-proto": "https" } });
  expect(res.headers.get("set-cookie")).toMatch(/; Secure/);
});

test("a page says the host its links carry, where one is said; anything more than a name stops the start", async () => {
  const shell = `<html><body><catboat-doc doc="members"></catboat-doc></body></html>`;
  const served = async (options: CatboatOptions = {}) => {
    const { s } = household(undefined, options);
    const { at } = serve(
      s,
      s.page("/", () => new Response(shell)),
    );
    return (await fetch(`${at}/`, { headers: { cookie: "link=foo" } })).text();
  };
  const was = process.env.LINK_HOST;
  try {
    // none said, and the page says nothing: its links are at its own address
    delete process.env.LINK_HOST;
    expect(await served()).toStartWith(`<html><body>`);
    expect(await served({ linkHost: " Mac.local " })).toStartWith(`<html data-link-host="mac.local"><body>`);
    // the setting says it where the app doesn't
    process.env.LINK_HOST = "mac.local";
    expect(await served()).toStartWith(`<html data-link-host="mac.local"><body>`);
    expect(await served({ linkHost: "[fe80::1]" })).toStartWith(`<html data-link-host="[fe80::1]"><body>`);
    // a link pasted there by mistake isn't said again
    for (const more of ["http://mac.local", "mac.local:3430", "mac.local:80", "[::1]:3430", "mac.local/in/s", "::1"]) {
      process.env.LINK_HOST = more;
      expect(() => household()).toThrow(
        /^LINK_HOST isn't a host name: say the name alone, with no http:\/\/ and no port$/,
      );
    }
  } finally {
    if (was === undefined) delete process.env.LINK_HOST;
    else process.env.LINK_HOST = was;
  }
});

test("the page arrives with its documents filled, for its viewer alone, and rev skips resending", async () => {
  const shell = `<catboat-doc id="lists" doc="lists"></catboat-doc><catboat-doc id="members" doc="members"></catboat-doc>
    <catboat-doc id="list"></catboat-doc>`;
  const { db, at, page, peter, made } = await friends((s) => s.page("/", () => new Response(shell)));
  const samToken = db
    .query<{ token: string }, []>(`select decrypt(token) token from catboat_link where member = 2 and label is null`)
    .get()!.token;
  const tricky = `Say "hi" & <b>bold</b> &amp;`;
  const second = await peter.say({ doc: "lists", kind: "a-list", fields: { name: tricky } });
  await peter.say({ doc: "members", kind: "a-link", fields: { name: "claude" } });

  const get = async (link?: string) => {
    const res = await fetch(`${at}/`, link ? { headers: { cookie: `link=${link}` } } : undefined);
    return { res, html: await res.text() };
  };
  const revs = (html: string) => {
    const out: Record<string, string | null> = {};
    new HTMLRewriter()
      .on("catboat-doc", {
        element(el) {
          out[el.getAttribute("id")!] = el.getAttribute("rev");
        },
      })
      .transform(html);
    return out;
  };

  // no link or a link that opens nothing gets the bare shell
  for (const link of [undefined, "nobody"]) {
    const { html } = await get(link);
    expect(revs(html)).toEqual({ lists: null, members: null, list: null });
    expect(html).not.toContain("<a-list");
    expect(html).not.toContain("<a-member");
  }

  // Peter's HTML holds his lists, members, agent link, and revs; the hash-named open list is left empty
  const p = await get("foo");
  expect(p.res.headers.get("cache-control")).toBe("no-store");
  const pRevs = revs(p.html);
  expect([typeof pRevs.lists, typeof pRevs.members, pRevs.list]).toEqual(["string", "string", null]);
  expect(p.html).toContain(`key="${made.key}"`);
  expect(p.html).toContain(`name="Shopping"`);
  expect(p.html).toContain(`name="Say &quot;hi&quot; &amp; &lt;b&gt;bold&lt;/b&gt; &amp;amp;"`);
  expect(p.html).toContain(`name="claude"`);

  // Sam's HTML holds none of Peter's lists, and not the link he made for an agent. His own link it has, as every person's
  const s = await get(samToken);
  expect(revs(s.html).lists).toEqual(expect.any(String));
  expect(s.html).not.toContain("Shopping");
  expect(s.html).toContain(`data-path="/in/foo"`);
  expect(s.html).not.toContain("claude");
  expect(s.html).toContain(`name="Sam"`);

  // matching rev: registers open and sends nothing, yet hears what changes after; filled, then opened by its
  // socket, the doc was asked once
  const asks = spyOn(db, "query");
  const filled = await get("foo");
  const fresh = await page("foo");
  fresh.send({ open: "lists", rev: revs(filled.html).lists });
  await fresh.quiet();
  expect(asks.mock.calls.filter(([q]) => q.startsWith("/* doc_lists */")).length).toBe(1);
  asks.mockRestore();
  const third = await peter.say({ doc: "lists", kind: "a-list", fields: { name: "Later" } });
  expect(await fresh.next()).toEqual([third]);

  // a change ends with the doc's rev as it is now
  const now = fresh.revs.get("lists")!;
  expect(now).not.toBe(pRevs.lists);
  // stale rev: the doc's top, whole, in one, with its rev, for the page to put right where it stands
  const stale = await page("foo");
  expect(await stale.says({ open: "lists", rev: "~stale" }, 3)).toEqual([made, second, third]);
  expect(stale.revs.get("lists")).toBe(now);
  // asked with the rev a change ended with, as a page whose socket came back is, it is told nothing
  const back = await page("foo");
  back.send({ open: "lists", rev: now });
  await back.quiet();

  // in production (`fresh = false`) the shell is fetched once and kept
  let shells = 0;
  const prod = catboat(db);
  const { server } = serve(
    prod,
    prod.page("/", () => {
      shells++;
      return new Response(`<catboat-doc doc="lists"></catboat-doc>`, { headers: { "content-type": "text/html" } });
    }),
  );
  expect(await (await fetch(server.url, { headers: { cookie: "link=foo" } })).text()).toContain("Shopping");
  expect(await (await fetch(server.url, { headers: { cookie: "link=foo" } })).text()).toContain("Shopping");
  expect(shells).toBe(1);
});
