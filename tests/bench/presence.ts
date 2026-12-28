// Presence and notifications over real local websockets (tests/bench/presence.md).
// bun run bench presence [--people 16,64,256] [--file]
import { Database } from "bun:sqlite";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

import { catboat } from "catboat";

import { file, machine, median, people } from "./options.ts";

// With --file, who is let in is read from a file at each check.
const signIns = `${tmpdir()}/catboat-presence-${process.pid}`;

// No docs isolates the checks in s.changed(). One doc times a marked write from the first page.
// Ten views of one note separate the checks during s.write() from those when each view catches up.
type Case = { name: string; views: number; half?: "now" | "later"; reverse?: boolean; tabs?: boolean };
const cases: Case[] = [
  { name: "all stay", views: 0 },
  { name: "half leave, survivors opened first", views: 0, half: "now" },
  { name: "half leave, departures opened first", views: 0, half: "now", reverse: true },
  { name: "all stay", views: 1 },
  { name: "half leave", views: 1, half: "now" },
  { name: "half leave during delayed delivery", views: 1, half: "later" },
  { name: "one person, half the tabs close", views: 1, half: "now", tabs: true },
  { name: "all stay, server writes", views: 10 },
];

function store(docs: string[]) {
  const db = new Database(":memory:");
  db.run("create table catboat_present (who not null primary key) without rowid");
  if (docs.length) {
    db.run("create table note (words); insert into note values ('old')");
    for (const doc of docs)
      db.run(`create view doc_${doc} (who, doc, kind, key, fields) as
        select who, '${doc}', 'a-note', 1, json_object('words', words, 'people', (select count(*) from catboat_present))
        from catboat_present, note`);
    db.run(`create trigger edit instead of update on doc_note0 begin
      update note set words = new.fields ->> 'words';
    end`);
  }
  return db;
}

async function run(c: Case, n: number) {
  const docs = Array.from({ length: c.views }, (_, i) => `note${i}`);
  const stay = c.half ? n - Math.floor(n / 2) : n;
  const later = c.half === "later";
  // If people leave during delivery, the writer has already heard the edit and must hear the new count too.
  const expected = stay * docs.length + (later ? 1 : 0);
  const present = c.tabs ? 1 : stay;
  const db = store(docs);
  let checks = 0;
  let started = false;
  let admitted = n;
  const admit = (k: number) => {
    admitted = k;
    if (file) writeFileSync(signIns, String(k));
  };
  admit(n);
  const s = catboat(db, undefined, {
    cookie: "link",
    who(session) {
      checks++;
      const id = Number(session);
      return id > (file ? Number(readFileSync(signIns, "utf8")) : admitted) ? null : c.tabs ? 1 : id;
    },
  });
  let immediate = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    routes: s.routes,
    websocket: {
      ...s.websocket,
      async message(ws, text) {
        if (text === "end") return void ws.send("end");
        await s.websocket.message(ws, text);
        immediate = checks;
        if (started && later) admit(stay);
      },
    },
  });
  const pages: WebSocket[] = [];
  const failed = Promise.withResolvers<never>();
  const ready = Promise.withResolvers<void>();
  const done = Promise.withResolvers<void>();
  const ended = Promise.withResolvers<void>();
  const wait = (p: Promise<void>) => Promise.race([failed.promise, p]);
  const fail = (why: string) => failed.reject(new Error(`${c.name}, ${n} pages, ${c.views} views: ${why}`));
  let opened = 0,
    closed = 0,
    received = 0,
    replies = 0;
  let start = 0,
    answer: number | undefined,
    last = 0;
  const complete = () => {
    if (closed === n - stay && received === expected && answer !== undefined) done.resolve();
  };
  const timeout = setTimeout(
    () => fail(`timed out with ${opened} opens, ${closed} closes and ${received} changes`),
    30_000,
  );
  try {
    // Open in order. Subscribe only after everyone's here, so setup changes no open doc.
    for (let i = 1; i <= n; i++) {
      const id = c.reverse ? n + 1 - i : i;
      const ws = new WebSocket(`ws://127.0.0.1:${server.port}/live`, {
        // @ts-expect-error Bun's WebSocket takes headers
        headers: { cookie: `link=${id}` },
      });
      pages.push(ws);
      const seen = new Set<string>();
      let beforeDeparture = later && id === 1;
      ws.onerror = () => fail("socket error");
      ws.onclose = (e) => {
        if (!started || id <= stay || e.code !== 4401) return fail("unexpected close");
        closed++;
        complete();
      };
      ws.onmessage = (e) => {
        if (e.data === "end") {
          if (++replies === stay) ended.resolve();
          return;
        }
        const m = JSON.parse(e.data);
        if (started && id > stay) return fail("a departing page heard a change");
        if (m.done === 1 && m.doc === "note0" && c.views === 1 && id === 1 && started && answer === undefined) {
          answer = performance.now() - start;
        } else if (!started) {
          const note = m.things?.[0];
          if (
            !docs.includes(m.doc) ||
            seen.has(m.doc) ||
            m.things?.length !== 1 ||
            note.kind !== "a-note" ||
            note.key !== 1 ||
            note.fields?.words !== "old" ||
            note.fields.people !== (c.tabs ? 1 : n)
          )
            return fail("wrong initial doc");
          seen.add(m.doc);
          if (++opened === n * docs.length) ready.resolve();
          return;
        } else {
          if (
            !seen.has(m.doc) ||
            m.kind !== "a-note" ||
            m.key !== 1 ||
            // only the fields that changed are told
            ![undefined, "new"].includes(m.fields?.words) ||
            ![undefined, beforeDeparture ? n : present].includes(m.fields?.people) ||
            !m.rev
          )
            return fail("wrong or duplicate change");
          if (beforeDeparture) beforeDeparture = false;
          else seen.delete(m.doc);
          received++;
          last = performance.now() - start;
        }
        complete();
      };
      await wait(new Promise<void>((resolve) => (ws.onopen = () => resolve())));
    }
    if (docs.length) {
      for (const ws of pages) for (const open of docs) ws.send(JSON.stringify({ open }));
      await wait(ready.promise);
    }
    const edit = { doc: "note0", kind: "a-note", key: 1, fields: { words: "new" } };
    checks = 0;
    started = true;
    if (!later) admit(stay);
    start = performance.now();
    if (c.views === 1) pages[0]!.send(JSON.stringify({ ...edit, mark: 1 }));
    else {
      if (c.views) await s.write(1, edit);
      else await s.changed();
      answer = performance.now() - start;
      immediate = checks;
      complete();
    }
    await wait(done.promise);
    const result = { immediate, delayed: checks - immediate, checks, closed, received, answer: answer!, last };
    const here = db.query("select who from catboat_present order by who").values().flat();
    if (here.length !== present || here.some((who, i) => who !== i + 1) || s.behind())
      throw new Error("wrong presence or docs left behind");
    // Outside the timing, read past any extra changes already on their way to a surviving page.
    for (const ws of pages) if (ws.readyState === WebSocket.OPEN) ws.send("end");
    await wait(ended.promise);
    return result;
  } finally {
    clearTimeout(timeout);
    for (const ws of pages) ws.onclose = ws.onerror = null;
    await server.stop(true);
    db.close();
  }
}

console.log(
  `\n## Presence and notifications\n\n${machine} Medians of five runs${file ? ", the provider reading a file" : ""}.\n`,
);
console.log(
  "| case | pages | views per page | closed | checks now | checks later | total checks | changes received | answer ms | last change ms |",
);
console.log("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
for (const n of people ?? [16, 64, 256]) {
  for (const c of cases) {
    // At most 32 docs besides the writer's are told before the answer (TOLD_BEFORE_ANSWER in src/runtime/tell/tell.ts).
    if (c.half === "later" && n <= 33) continue;
    const runs: Awaited<ReturnType<typeof run>>[] = [];
    for (let i = 0; i < 5; i++) runs.push(await run(c, n));
    const { closed, received, immediate } = runs[0]!;
    if (runs.some((r) => r.immediate !== immediate)) throw new Error("provider counts varied");
    // later, the pages are checked once a turn of delayed delivery, and a turn gives way after 10 ms (TELL_FOR in
    // src/runtime/tell/tell.ts): how many turns it takes is the machine's, so the fewest and most are said where they differ
    const spread = (k: "delayed" | "checks") => {
      const [least, most] = [Math.min(...runs.map((r) => r[k])), Math.max(...runs.map((r) => r[k]))];
      return least === most ? `${least}` : `${least}–${most}`;
    };
    const [delayed, checks] = [spread("delayed"), spread("checks")];
    const answer = median(runs.map((r) => r.answer)).toFixed(2);
    const last = c.views ? median(runs.map((r) => r.last)).toFixed(2) : "—";
    console.log(
      `| ${c.name} | ${n} | ${c.views} | ${closed} | ${immediate} | ${delayed} | ${checks} | ${received} | ${answer} | ${last} |`,
    );
  }
}
if (file) rmSync(signIns, { force: true });
