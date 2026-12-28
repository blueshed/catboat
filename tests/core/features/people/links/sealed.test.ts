// A secret said for a store (`LINK_KEY`): its links are kept sealed by it, and opened by no other.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { tmpdir } from "node:os";

import { catboat } from "catboat";
import { members } from "catboat/members";
import { plain, seals } from "catboat/seal";

import { household, serve, storeAt } from "../household.ts";

/** People and their lists, on a store in a file, started with this secret. */
const start = (file: string, secret?: string) => household(undefined, { db: storeAt(file), secret });

test("with a key said, a link is kept sealed: the store holds none as it is, and without the key none is opened", async () => {
  const { db, s } = household(undefined, { secret: "a key" });
  const { page } = serve(s);
  const root = await page("foo");
  await root.say({ open: "members" });
  const sams = await root.say({ doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const link = sams.fields!.path.slice(4);
  // all that's in the store, as a copy of its file would have it, says neither link
  const copy = Buffer.from(db.serialize()).toString("latin1");
  expect([copy.includes(link), copy.includes("foo"), copy.includes("sealed.")]).toEqual([false, false, true]);
  const kept = db.query<{ token: string }, []>(`select token from catboat_link where member = 2`).get()!.token;
  expect(
    db
      .query(`select decrypt(?) link, encrypt(?) kept, encrypt(null) none, unseal(?) aliasLink, seal(?) aliasKept`)
      .get(kept, link, kept, link),
  ).toEqual({
    link,
    kept,
    none: null,
    aliasLink: link,
    aliasKept: kept,
  });
  // another key opens nothing, and nor is anything opened that was never sealed
  const other = seals(new Database(":memory:"), "another key");
  expect([other.unseal(kept), other.unseal("sealed.AAAA"), other.unseal(link), other.unseal(null)]).toEqual([
    null,
    null,
    null,
    null,
  ]);
  expect(other.seal(link)).not.toBe(kept);
  // sealed as it was when catboat was named lightsail: a store sealed then opens its links (0.2.0)
  const then = "sealed.bUrY2pbLk5qbhpU1stPWiZ7OXAU9wAGgSk6F2w";
  const fixed = seals(new Database(":memory:"), "a fixed key");
  expect([fixed.seal("a fixed link"), fixed.unseal(then)]).toEqual([then, "a fixed link"]);
  // however a link is made, it isn't kept as it is
  expect(() => db.run(`insert into catboat_link (token, member, label) values ('as it is', 1, 'plain')`)).toThrow(
    "a link is kept encrypted",
  );
  expect(() => db.run(`update catboat_link set token = 'as it is' where member = 2`)).toThrow(
    "a link is kept encrypted",
  );
});

test("another key than a store's links were sealed with is said at the start; a member with no link is given one", async () => {
  const file = `${tmpdir()}/key.sqlite`;
  const first = start(file, "one key");
  first.db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1)`);
  first.db.run(`insert into catboat_link (token, member) values (encrypt('sams'), 2)`);
  first.db.close();
  expect(() => start(file, "another key")).toThrow(
    "LINK_KEY isn't the secret 2 of this store's links were sealed with",
  );
  // the key lost, the links it sealed are taken out, and each member has a new one
  const store = new Database(file);
  store.run(`delete from catboat_link`);
  store.close();
  const { db } = start(file, "another key");
  expect(db.query(`select member, decrypt(token) link from catboat_link order by member`).all()).toEqual([
    { member: 1, link: "foo" },
    { member: 2, link: expect.stringMatching(/^[0-9a-f]{32}$/) },
  ]);
});

test("a key said once a store has links seals them all, one past its end too, which opens given its days again", async () => {
  const file = `${tmpdir()}/ended.sqlite`;
  const plain = start(file);
  plain.db.run(
    `insert into catboat_link (token, member, label, until) values ('old-bot', 1, 'OldBot', '2000-01-01T00:00:00Z')`,
  );
  plain.db.close();
  const { db } = start(file, "a key");
  const kept = () =>
    db.query<{ token: string }, []>(`select token from catboat_link where label = 'OldBot'`).get()!.token;
  const opens = () => db.query(`select 1 from link where decrypt(token) = 'old-bot'`).get() != null;
  expect([kept().startsWith("sealed."), opens()]).toEqual([true, false]);
  db.run(`update catboat_link set until = null where label = 'OldBot'`);
  expect(opens()).toBe(true);
});

test("a secret is said once for a store: asked again it is the same, and said two ways it stops", async () => {
  const sql = "";
  // said to the members, the join has it without being told
  const sealed = new Database(":memory:");
  members(sealed, sql, { secret: "a key", root: "foo" });
  expect(await catboat(sealed).whoHas("foo")).toBe(1);
  expect(await catboat(sealed, "a key").whoHas("foo")).toBe(1);
  // half an app sealing and half not would open nothing and say nothing: it says so, either way round
  expect(() => catboat(sealed, "another")).toThrow("this one was told two things");
  expect(() => catboat(sealed, "")).toThrow("this one was told two things");
  const open = new Database(":memory:");
  members(open, sql, { root: "foo" });
  expect(await catboat(open).whoHas("foo")).toBe(1);
  expect(() => catboat(open, "a key")).toThrow("this one was told two things");
  // SQL as it reads with no key: `encrypt`/`decrypt` (and legacy `seal`/`unseal`) gone, whatever is inside left
  expect(plain("values (encrypt(lower(hex(randomblob(16)))), 1); select decrypt(l.token), reencrypt(x) from t")).toBe(
    "values ((lower(hex(randomblob(16)))), 1); select (l.token), reencrypt(x) from t",
  );
  expect(plain("values (ENCRYPT (x), DECRYPT(y), SEAL (z), UnSeal(w))")).toBe("values ((x), (y), (z), (w))");
  expect(plain("values (seal(lower(hex(randomblob(16)))), 1); select unseal(l.token), reseal(x) from t")).toBe(
    "values ((lower(hex(randomblob(16)))), 1); select (l.token), reseal(x) from t",
  );
  // words that only mention one, in a string or a comment, are kept; one left open ends, as SQLite will say
  const kept = `select 'use seal(x) here', "unseal(" -- seal(
  /* unseal( */ from t`;
  expect(plain(kept)).toBe(kept);
  expect(plain("select seal(token from t")).toBe("select (token from t");
});

test("with no key said a store is plain SQLite: read by anything that reads SQLite; sealed, it needs catboat", async () => {
  const read = async (key: string) => {
    const file = `${tmpdir()}/plain-${key || "none"}.sqlite`;
    const { db } = start(file, key);
    db.run(`insert into doc_members (who, doc, kind, fields) values (1, 'members', 'a-member', '{"name":"Sam"}')`);
    db.close();
    // another connection, as `sqlite3` or a backup tool would be: it knows nothing of catboat
    const other = new Database(file);
    try {
      return other.query(`select count(*) n from docs where who = 1 and doc = 'members'`).get();
    } finally {
      other.close();
    }
  };
  expect(await read("")).toEqual({ n: 2 });
  await expect(read("a key")).rejects.toThrow("no such function: decrypt");
});

test("with no key said a link is kept as it is; a key said later seals each where it stands; and then it is needed", async () => {
  const file = `${tmpdir()}/nokey.sqlite`;
  // no key: among people who trust each other, a link is kept as it is, and SQL's `encrypt` says what it's given
  const plain = start(file);
  plain.db.run(`insert into doc_members (who, doc, kind, fields) values (1, 'members', 'a-link', '{"name":"claude"}')`);
  const { token } = plain.db
    .query<{ token: string }, []>(`select token from catboat_link where label = 'claude'`)
    .get()!;
  expect(token).toMatch(/^[0-9a-f]{32}$/);
  expect(
    plain.db.query(`select encrypt('x') e, decrypt('x') d, seal('x') s, unseal('x') u, encrypt(null) n`).get(),
  ).toEqual({ e: "x", d: "x", s: "x", u: "x", n: null });
  expect(plain.db.query(`select token from catboat_link where member = 1 and label is null`).get()).toEqual({
    token: "foo",
  });
  expect(await plain.s.whoHas(token, true)).toBe("agent/2");
  plain.db.close();
  // a key said for the first time: each link is sealed where it stands, and opens what it did
  const kept = start(file, "a key");
  expect(kept.db.query(`select count(*) n from catboat_link where token not like 'sealed.%'`).get()).toEqual({ n: 0 });
  expect(await kept.s.whoHas(token, true)).toBe("agent/2");
  expect(() => kept.db.run(`insert into catboat_link (token, member, label) values ('as it is', 1, 'plain')`)).toThrow(
    "a link is kept encrypted",
  );
  kept.db.close();
  // and from then on it is needed: without it, nothing would open, so it doesn't start
  expect(() => start(file)).toThrow("This store's links are sealed: say LINK_KEY");
});
