// The harbour and the headcount on PostgreSQL (`POSTGRES_URL`), each written into the blank page through its door from
// the same files as on SQLite, the harbour's SQL said again for it (`harbour/postgres/`): approved, set up in Needs, and
// opened in happy-dom, their answers worked out by each member's cells. `harbour.test.ts` and `headcount.test.ts` walk
// all of each on SQLite.
import { expect } from "bun:test";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import { write } from "../../examples/assemblies/carry.ts";
import { browser, enter, leave, until } from "../dom.ts";
import { loadPg, onPostgres, pgTest } from "../pg.ts";
import { reopened } from "./started.ts";

const { sql, fresh, rows, trialRole } = onPostgres();
const dir = `${tmpdir()}/catboat-blank-compute-pg-${process.pid}`;

const weather = {
  current: {
    time: "2026-12-21T09:30",
    wind_speed_10m: 12,
    wind_gusts_10m: 18,
    wind_direction_10m: 270,
    is_day: 1,
  },
  hourly: { time: ["2026-12-21T09:00", "2026-12-21T10:00"], wind_speed_10m: [12, 11] },
};
const $ = <T extends Element = HTMLElement>(q: string) => document.querySelector(q) as T;

pgTest("the harbour and the headcount, on PostgreSQL, are set up in Needs and worked out by the cells", async () => {
  const { blankPostgres } = await loadPg();
  const schema = fresh();
  const { trialSql } = await trialRole();
  const { s, server, writer, store, stop } = await blankPostgres(sql, {
    port: 0,
    root: "foo",
    schema,
    trialSql,
    store: folder(dir),
    compute: {
      net: {
        lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
        fetch: () => Promise.resolve(Response.json(weather)),
      },
    },
  });
  const at = `http://localhost:${server.port}`;
  const write1 = (doc: string, kind: string, key: unknown, fields: object, me = 1) =>
    s.writeAsync(me, { doc, kind, key, fields } as Parameters<typeof s.writeAsync>[1]);
  const setUp = async (me: number, name: string, most: string[]) => {
    for (const { key, fields } of await s.readAsync(me, "needs")) {
      const { file, met } = fields as unknown as { file: string; met: boolean };
      if (file === `${name}.needs.json` && !met && (!most.length || most.includes(String(key))))
        await write1("needs", "a-need", key, { use: "mine" }, me);
    }
  };
  let onPage = false;
  try {
    for (const [version, name] of ["harbour", "headcount"].entries()) {
      const told = await write(
        `${at}${writer}`,
        new URL(`../../examples/assemblies/${name}`, import.meta.url).pathname,
      );
      const { key } = (JSON.parse(told) as { key: number }[])[0]!;
      const tried = await until(async () => {
        const [a] = await rows<{ tested: string | null; fails: number }>(
          `select tested, fails from "${schema}".catboat_assembly where id = ${key}`,
        );
        return a?.tested && a;
      }, "tested");
      expect([name, tried.tested, tried.fails]).toEqual([name, expect.stringContaining("It runs"), 0]);
      await store.mutate(
        async (tx) =>
          void (await tx`insert into catboat_assembly_seen (assembly, member, draft, version) values (${key}, 1, 1, ${version})`),
      );
      await write1("assemblies", "an-assembly", key, { approve: { draft: 1, version } });
    }
    // an agent is told of each, in the words beside its files
    const words = (await s.readAsync(1, "code")).filter((t) => t.kind === "a-word").map((t) => t.key);
    expect(words).toEqual(["harbour.md", "headcount.md"]);
    await write1("members", "a-member", 1, { name: "Peter" });
    await store.mutate(async (tx) => void (await tx`insert into member (name, inviter) values ('Ben', 1)`));

    browser.link = "foo";
    enter(`${at}/`);
    onPage = true;
    await reopened(`${at}/harbour`);
    const says = () => $("#says")?.textContent;
    const why = () => $("#why")?.textContent;
    await until(() => says() === "Not set up yet", "not set up");
    await setUp(1, "harbour", []);
    await until(() => says() === "Stay ashore" && $("#scene .kn").textContent === "12 knots", "the answer");
    expect(why()).toBe("Two are needed aboard, and no one is.");
    expect([...document.querySelectorAll("#sailors .who")].map((w) => w.textContent)).toEqual(["Peter (you)", "Ben"]);
    await expect(write1("crew", "a-sailor", 2, { aboard: 1 })).rejects.toThrow("only they say whether they are aboard");
    $<HTMLInputElement>("#aboard").checked = true;
    $("#aboard").dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => why() === "Two are needed aboard, and only one is.", "me aboard");
    await setUp(2, "harbour", ["harbour/max_wind"]);
    await write1("cells", "a-cell", "harbour/max_wind", { json: "22" }, 2);
    await write1("crew", "a-sailor", 2, { aboard: 1 }, 2);
    await until(() => says() === "We sail", "we sail");
    expect(why()).toBe("12 knots, within Peter's 18.");
    $<HTMLInputElement>("#limit").value = "10";
    $("#limit").dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => why() === "12 knots is over Peter's 10.", "over my limit");

    await reopened(`${at}/headcount`);
    await until(() => $("#unset")?.hidden === false, "not set up");
    await setUp(1, "headcount", []);
    await setUp(2, "headcount", ["guests"]);
    await write1("cells", "a-cell", "guests", { json: "2" }, 2);
    const total = () => document.querySelector("the-cell")!.shadowRoot!.querySelector("output")?.textContent;
    await until(() => total() === "2", "Ben's");
    $<HTMLInputElement>("#guests").value = "3";
    $("#guests").dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => total() === "5", "everyone's together");
  } finally {
    if (onPage) await leave();
    await stop();
  }
});

pgTest(
  "a folder's `postgres/` files take the place of its own there, a stylesheet and what it imports too",
  async () => {
    const { blankPostgres } = await loadPg();
    const { trialSql } = await trialRole();
    const { s, server, writer, stop } = await blankPostgres(sql, {
      port: 0,
      root: "foo",
      schema: fresh(),
      trialSql,
      store: folder(dir),
    });
    try {
      const at = `${dir}-styled`;
      for (const [name, css] of [
        ["look.css", "b { color: red; }\n"],
        ["postgres/look.css", `@import "./more.css";\nb { color: blue; }\n`],
        ["postgres/more.css", "i { color: blue; }\n"],
      ] as const)
        await Bun.write(`${at}/${name}`, css);
      await write(`http://localhost:${server.port}${writer}`, at);
      expect((await s.readAsync(1, "assemblies"))[0]!.fields!.code).toEqual({
        "look.css": "b { color: blue; }\n",
        "more.css": "i { color: blue; }\n",
      });
    } finally {
      await stop();
    }
  },
);
