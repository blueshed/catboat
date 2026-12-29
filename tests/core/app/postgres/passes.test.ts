// What PostgreSQL has of a page that signed in with an account, while it reads the app's code and has a Preview open: a hash of
// its session and of each pass, so a copy of the database, or whoever reads it, comes in by none of it.
import { expect } from "bun:test";

import { catboat } from "../../../../src/features/people/catboat.ts";
import type { SignIn } from "../../../../src/features/people/sign-in/sign-in.ts";
import type { Socket } from "../../../../src/runtime/who/auth.ts";
import { onPostgres, pgTest } from "../../../pg.ts";
import { until } from "../../../until.ts";

const { sql, fresh } = onPostgres();
const ROOT = "root-of-the-first-member";
const signIn: SignIn = {
  routes: (signedIn) => ({ "/sign-in": (req) => signedIn(req, { issuer: "stand-in", subject: "ann" }) }),
};

for (const secret of ["", "a secret that is long enough for links"])
  pgTest(
    `nothing that the database has of an open page lets anybody in, ${secret ? "with" : "without"} LINK_KEY`,
    async () => {
      const { postgresApp } = await import("../../../../src/app/postgres/postgres.ts");
      const schema = fresh();
      const serve = async () => {
        const { s, stop } = await postgresApp(sql, "", {
          schema,
          root: ROOT,
          secret,
          signIn,
          assemblies: true,
        });
        const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
        const at = server.url.origin;
        const get = async (path: string, cookie = "") =>
          (await fetch(at + path, { redirect: "manual", headers: { cookie } })).status;
        return { s, at, get, stop: async () => void (await server.stop(true), await stop()) };
      };
      const [one, two] = [await serve(), await serve()];
      const cookieOf = (answer: Response) =>
        answer.headers
          .getSetCookie()
          .find((one) => !one.includes("=;"))!
          .split(";")[0]!;
      const invited = cookieOf(await fetch(`${one.at}/in/${ROOT}`, { redirect: "manual" }));
      const cookie = cookieOf(await fetch(`${one.at}/sign-in`, { redirect: "manual", headers: { cookie: invited } }));

      const write = (fields: object, key?: number) =>
        one.s.write(1, { doc: "assemblies", kind: "an-assembly", key, fields });
      const tried = (key: number) =>
        until(async () => {
          const it = (await one.s.read(1, "assemblies")).find((thing) => Number(thing.key) === key);
          return it?.fields?.tested != null;
        }, `assembly ${key} is tried`);
      await write({ says: "a module", code: { "a.js": "export const a = 1;" } });
      await tried(1);
      await write({ approve: { draft: 1, version: 0 } }, 1);
      await write({ says: "another", code: { "b.js": "export const b = 1;" } });
      await tried(2);

      /** A page on a server: the passes it is given to the code, and to its Preview. */
      const pageOn = async ({ at }: { at: string }) => {
        const ws = new WebSocket(`${at.replace("http", "ws")}/live`, { headers: { cookie, origin: at } } as never);
        const told: Record<string, unknown>[] = [];
        ws.onmessage = ({ data }) => told.push(JSON.parse(String(data)) as Record<string, unknown>);
        await until(() => ws.readyState === WebSocket.OPEN, "the page is live");
        ws.send(JSON.stringify({ open: "code" }));
        ws.send(JSON.stringify({ try: 2, open: "members" }));
        const said = (what: string) => until(() => told.find((one) => one[what])?.[what] as string, what);
        return {
          ws,
          code: `/code/p/${await said("codePass")}/v/1/a.js`,
          preview: `/code/try/${await said("pass")}/b.js`,
        };
      };
      const page = await pageOn(one);
      const session = cookie.split("=")[1]!;
      const rows = (await sql.unsafe(`
        select pass, link from "${schema}".catboat_pass union all select pass, link from "${schema}".catboat_preview
      `)) as { pass: string; link: string }[];
      expect(rows.length).toBe(2);

      // each pass works, on the page's server and on another
      for (const { get } of [one, two])
        expect([await get(page.code), await get(page.preview), await get("/session", cookie)]).toEqual([200, 200, 200]);
      // and nothing in the rows does, as a session, a link or a pass
      for (const { pass, link } of rows)
        for (const word of [pass, link, link.replace(/^session:/, "")]) {
          expect(word).not.toContain(session);
          expect(await one.s.whoHas(word)).toBeNull();
          expect(await one.s.whoHas(word, true)).toBeNull();
          expect([
            await one.get("/session", `session=${encodeURIComponent(word)}`),
            await one.get(`/code/p/${encodeURIComponent(word)}/v/1/a.js`),
            await one.get(`/code/try/${encodeURIComponent(word)}/b.js`),
          ]).toEqual([401, 401, 401]);
        }

      // a row as catboat had it before opens nothing, and its page, back on a server of today's, is given passes that do
      const old = "a-pass-as-it-was";
      await sql.unsafe(`insert into "${schema}".catboat_pass values ($1, '1', $2, 'code', $3)`, [
        old,
        session,
        Date.now() + 60_000,
      ]);
      expect(await two.get(`/code/p/${old}/v/1/a.js`)).toBe(401);
      const again = await pageOn(two);
      expect([await two.get(again.code), await two.get(again.preview)]).toEqual([200, 200]);

      // once the session has ended, so have its passes
      await fetch(`${one.at}/out`, { method: "POST", redirect: "manual", headers: { cookie, origin: one.at } });
      for (const { get } of [one, two])
        expect([await get(page.code), await get(page.preview), await get(again.code)]).toEqual([401, 401, 401]);
      page.ws.close();
      again.ws.close();
      await one.stop();
      await two.stop();
    },
    30_000,
  );

pgTest("a session that a provider of the app's own calls `session:…` has a pass that works", async () => {
  const { postgresApp } = await import("../../../../src/app/postgres/postgres.ts");
  const { issuePgPass, keptOf, verifyPgPass } = await import("../../../../src/features/people/links/postgres/pass.ts");
  const { store, stop } = await postgresApp(sql, "", { schema: fresh(), root: ROOT });
  const session = "session:of-its-own";
  const s = catboat(store, "", { cookie: "own", who: (it) => (it === session ? 1 : null) });
  const link = keptOf(store, { link: session, guest: false } as Socket["data"]);
  const { pass } = await issuePgPass(store, 1, link, "code");
  expect(await verifyPgPass(store, s, pass, "code")).toEqual({ who: 1 });
  await s.drain();
  await stop();
});

pgTest(
  "a guest's link that begins with `session:` has a pass that works, where people sign in with accounts",
  async () => {
    const { postgresApp } = await import("../../../../src/app/postgres/postgres.ts");
    const { issuePgPass, keptOf, verifyPgPass } =
      await import("../../../../src/features/people/links/postgres/pass.ts");
    const shop = `create table customer (id integer primary key, token text not null);
    insert into customer values (1, 'session:of-a-guest');
    create view link (token, who, agent) as select token, who, agent from member_links
      union all select token, 'customer/' || id, 0 from customer;`;
    const { s, store, stop } = await postgresApp(sql, { shop }, { schema: fresh(), root: ROOT, signIn });
    s.page("/guest", () => new Response("<p>a guest's</p>"), { guest: true });
    const link = keptOf(store, { link: "session:of-a-guest", guest: true } as Socket["data"]);
    const { pass } = await issuePgPass(store, "customer/1", link, "code");
    expect(await verifyPgPass(store, s, pass, "code")).toEqual({ who: "customer/1" });
    await store.mutate(async (tx) => void (await tx`update customer set token = 'another'`));
    expect(await verifyPgPass(store, s, pass, "code")).toBeUndefined();
    await stop();
  },
);
