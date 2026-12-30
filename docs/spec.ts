// The spec's picture, `docs/spec.svg`: each loop's steps, data transforms, boundaries (Browser, Server + DocStore,
// isolated in-memory copies, person-only approval gate), branches, and open todos from `docs/open.md`.
// `bun run phases` draws it again; `tests/core/spec.test.ts` fails while it is behind `docs/spec.md` or `docs/open.md`.

type Box = { title: string; slugs: string[]; n?: number };
type Role = "app" | "ls" | "human" | "side";

/** Each phase's visual role: app-authored (green), catboat runtime (purple), or human-only gate (amber). */
const ROLE: Record<string, Role> = {
  query: "app",
  component: "app",
  triggers: "app",
  "component-again": "app",
  assembly: "app",
  approve: "human",
};

/** Short concrete transform captions shown inside each phase card (two concise lines). */
const TRANSFORM: Record<string, [string, string]> = {
  subscribe: ["GET page, then WS { open, rev }", "names each <catboat-doc>"],
  query: ["doc_<name>(who, doc)", "→ rows + optional sort"],
  json: ["top-level & nested things", "→ JSON text + rev hash"],
  dom: ["HTMLRewriter (SSR)", "→ <kind key data-*>"],
  component: ["Thing shadow DOM + ::part()", "data-* & <slot> → UI"],
  write: ["write event / <form> submit", "→ { doc, kind, key, fields, mark }"],
  socket: ["/live auth & catboat_present", "topic sub · routes msgs"],
  triggers: ["DocStore tx + INSTEAD OF", "triggers & CHECK → touched"],
  delta: ["touched tables → re-query parts", "→ per-(who, doc) hash of each field"],
  publish: ["per-(who, doc) topic fan-out", "→ changed fields / null + rev"],
  "dom-change": ["in-place DOM patch by key", "& after · keeps focus/scroll"],
  "component-again": ["shared MutationObserver batch", "→ render(), leaves active input"],
  stands: ["live DB schema + doc_code", "a-plan · /code/v/<v> ES modules"],
  assembly: ["run-once SQL, JS, CSS, .md", "+ needs → doc_assemblies"],
  trial: ["child proc (5s) · scrubbed copy", "JS/SQL guards, restart, health"],
  frame: ["CSP srcdoc iframe · viewer copy", "postMessage relay · records seen"],
  approve: ["PERSON ONLY · { draft, version }", "atomic tx: forward + live + v++"],
  "app-again": ["publish doc_code + MCP docs", "append→hot-import · edit→reload"],
};

/** Where each "Beside the loops" capability plugs into the two loops. */
const BESIDE_NOTE: Record<string, string> = {
  who: "gates 1, 2, 7, 8, 10 · sign-in/guest links, AUTH, LINK_KEY",
  door: "enters 2, 3 (read) & 8 (write) · stateless MCP at /mcp/:token",
  compute: "docs cells/credentials · external sources, formulas & needs",
  files: "reads 2 (who / anyone) · file:<sha256>.<ext> in folder or Bun.s3",
  trail: "hooks 8 tx · optional audit trail (trail) & per-member undo/redo",
  routes: "drives 1 · maps URL paths to docs & <*-page> elements",
  apps: "static examples, blank template, verify gate & deploys",
};

/** The open todos of a box, as its badge says them: their numbers, or how many, where they wouldn't fit. */
const badge = (nums: number[]) =>
  nums.length > 4 ? `${nums.length} todos` : `${nums.length === 1 ? "todo" : "todos"} ${nums.join(" · ")}`;

/** Each loop's phases from its own section's table, and what sits beside them from its list. */
export function phases(spec: string) {
  const loops = [...spec.matchAll(/^## (The [a-z]+ loop)\n([\s\S]*?)(?=^## )/gm)].map((l) => ({
    title: l[1]!,
    boxes: [...l[2]!.matchAll(/^\| (\d+) +\| ([^|]+?) +\| `([a-z-]+)` +\|/gm)].map((m): Box => ({
      n: Number(m[1]),
      title: m[2]!,
      slugs: [m[3]!],
    })),
  }));
  const beside: Box[] = [...spec.matchAll(/^- \*\*([^*]+)\*\* \(([^)]+)\):/gm)].map((m) => ({
    title: m[1]!,
    slugs: [...m[2]!.matchAll(/`([a-z-]+)`/g)].map((s) => s[1]!),
  }));
  return { loops, beside };
}

const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** The todos of `docs/open.md`, a line each: "- **550 and 649** (`apps`): what is so". */
export const todosIn = (open: string) =>
  [...open.matchAll(/^- \*\*([^*]+)\*\* \(`([a-z-]+)`\): /gm)].map((m) => ({
    n: m[1]!.split(" and ").map(Number),
    phase: m[2]!,
  }));

/** The picture, drawn from the spec's words and the todos. */
export function draw(spec: string, todos: string) {
  const open = new Map<string, number[]>();
  for (const { n, phase } of todosIn(todos)) open.set(phase, [...(open.get(phase) ?? []), ...n]);
  for (const n of open.values()) n.sort((a, b) => a - b);
  const { loops, beside } = phases(spec);
  const bySlug = new Map<string, Box>();
  for (const loop of loops) for (const b of loop.boxes) bySlug.set(b.slugs[0]!, b);

  // 5-column aligned grid with generous 48px inter-column gaps so arrow labels sit cleanly in open space
  const [W, BW, BH, GAP] = [1328, 208, 108, 48];
  const COL = [64, 320, 576, 832, 1088] as const;
  const cx = (col: number) => COL[col]! + BW / 2;
  const gx = (col: number) => COL[col]! + BW + GAP / 2;

  const out: string[] = [];

  const arrow = (d: string, cls = "a", head = "h", start = "") =>
    out.push(
      `<path class="${cls}" d="${d}"${start ? ` marker-start="url(#${start})"` : ""} marker-end="url(#${head})"/>`,
    );
  const label = (x: number, y: number, text: string, cls = "lbl") =>
    out.push(`<text class="${cls}" x="${x}" y="${y}">${esc(text)}</text>`);

  const pill = (cxPos: number, y: number, text: string) => {
    const pw = Math.max(52, text.length * 6.3 + 16);
    out.push(`<rect class="todo-bg" x="${cxPos - pw / 2}" y="${y - 9}" width="${pw}" height="18" rx="9"/>`);
    out.push(`<text class="todo-t" x="${cxPos}" y="${y}">${esc(text)}</text>`);
  };

  const phaseBox = (slug: string, x: number, y: number) => {
    const b = bySlug.get(slug)!;
    const mid = x + BW / 2;
    const kind = ROLE[slug] ?? "ls";
    const [t1, t2] = TRANSFORM[slug]!;
    const nums = open.get(slug) ?? [];
    out.push(`<g class="${kind}"><rect x="${x}" y="${y}" width="${BW}" height="${BH}" rx="9"/>`);
    out.push(`<text class="h" x="${mid}" y="${y + 21}">${b.n} · ${esc(b.title)}</text>`);
    out.push(`<text class="xf" x="${mid}" y="${y + 43}">${esc(t1)}</text>`);
    out.push(`<text class="xf" x="${mid}" y="${y + 58}">${esc(t2)}</text>`);
    if (nums.length) {
      pill(mid, y + 85, badge(nums));
    } else {
      out.push(`<text class="slug" x="${mid}" y="${y + 85}">${esc(slug)}</text>`);
    }
    out.push("</g>");
  };

  const callout = (x: number, y: number, title: string, lines: string[]) => {
    const mid = x + BW / 2;
    out.push(`<g class="note"><rect x="${x}" y="${y}" width="${BW}" height="${BH}" rx="9"/>`);
    out.push(`<text class="nh" x="${mid}" y="${y + 22}">${esc(title)}</text>`);
    lines.forEach((l, i) => out.push(`<text class="xf" x="${mid}" y="${y + 45 + i * 16}">${esc(l)}</text>`));
    out.push("</g>");
  };

  // --- Header & Key ---
  const key: [Role, string, number][] = [
    ["app", "Green: app writes once (SQL views/triggers, components, assemblies)", 0],
    ["ls", "Purple: catboat", 468],
    ["human", "Amber: person gate", 618],
    ["side", "Grey: beside / callouts", 792],
  ];
  for (const [kind, words, dx] of key) {
    out.push(
      `<g class="${kind}"><rect x="${30 + dx}" y="46" width="18" height="18" rx="4"/></g>`,
      `<text class="k l t" x="${56 + dx}" y="55">${esc(words)}</text>`,
    );
  }

  // =========================================================================
  // 1. THE RUNTIME LOOP (CATBOAT) — Browser (top) vs Server + DocStore (bottom)
  // =========================================================================
  const rtTop = 94;
  out.push(
    `<text class="sec l" x="30" y="${rtTop}">The runtime loop — CatBoat (SSR load + live WebSocket sync)</text>`,
  );

  const brY = rtTop + 18;
  const brH = 166;
  const svY = brY + brH + 54;
  const svH = 304;
  out.push(`<rect class="lane" x="24" y="${brY}" width="${W - 48}" height="${brH}" rx="12"/>`);
  out.push(`<text class="lane-t" transform="translate(42,${brY + brH / 2}) rotate(-90)">BROWSER</text>`);

  out.push(`<rect class="lane lane-sv" x="24" y="${svY}" width="${W - 48}" height="${svH}" rx="12"/>`);
  out.push(`<text class="lane-t" transform="translate(42,${svY + svH / 2}) rotate(-90)">SERVER + DOCSTORE</text>`);

  const wireY = brY + brH + 27;
  out.push(`<line class="wire" x1="56" y1="${wireY}" x2="${W - 36}" y2="${wireY}"/>`);

  const yBr = brY + 42;
  const ySvA = svY + 26;
  const ySvB = svY + 174;

  // Browser row: 1, 5, 6, 11, 12
  phaseBox("subscribe", COL[0], yBr);
  phaseBox("component", COL[1], yBr);
  phaseBox("write", COL[2], yBr);
  phaseBox("dom-change", COL[3], yBr);
  phaseBox("component-again", COL[4], yBr);

  // Server Row A: 2, 4, 7, 10 + Multiplayer fan-out callout
  phaseBox("query", COL[0], ySvA);
  phaseBox("dom", COL[1], ySvA);
  phaseBox("socket", COL[2], ySvA);
  phaseBox("publish", COL[3], ySvA);
  callout(COL[4], ySvA, "Other subscribed pages", [
    "each receives its own",
    "per-who delta over WS",
    "(multiplayer fan-out)",
  ]);

  // Server Row B: 3, MCP entry callout, 8, 9 + Clock/external callout
  phaseBox("json", COL[0], ySvB);
  callout(COL[1], ySvB, "AI agent · /mcp/:token", [
    "reads JSON from 3 (read_doc)",
    "writes via 8 (same SQL rules)",
    "no browser, links, or approve",
  ]);
  phaseBox("triggers", COL[2], ySvB);
  phaseBox("delta", COL[3], ySvB);
  callout(COL[4], ySvB, "Clock & other writers", [
    "1 min tick (clock views)",
    "1 s pragma data_version",
    "→ re-checks open parts",
  ]);

  // --- Runtime arrows ---
  // 1 -> 2 (HTTP GET SSR)
  arrow(`M${cx(0)} ${yBr + BH} V${ySvA - 8}`);
  label(cx(0) + 8, wireY - 9, "HTTP GET", "lbl l");
  label(cx(0) + 8, wireY + 11, "(who, doc)", "lbl l");

  // 2 -> 3 (rows)
  arrow(`M${cx(0)} ${ySvA + BH} V${ySvB - 8}`);
  label(cx(0) + 8, ySvA + BH + 20, "rows, sort", "lbl l");

  // 3 -> 4 (JSON + rev -> HTMLRewriter) through wide gap between C0 and C1
  arrow(`M${COL[0] + BW} ${ySvB + 30} H${gx(0)} V${ySvA + BH / 2} H${COL[1] - 8}`);
  label(gx(0) + 6, ySvA + BH + 20, "JSON + rev", "lbl l");

  // 4 -> 5 (SSR filled HTML up to Browser)
  arrow(`M${cx(1)} ${ySvA} V${yBr + BH + 8}`);
  label(cx(1) + 8, wireY - 9, "filled HTML", "lbl l");
  label(cx(1) + 8, wireY + 11, "<catboat-doc rev>", "lbl l");

  // 1 -> 7 (WS { open, rev } subscribe along wire strip, subtle dashed)
  arrow(`M${COL[0] + BW - 22} ${yBr + BH} V${wireY} H${COL[2] + 34} V${ySvA - 8}`, "ad", "hd");
  label(gx(1) + 18, wireY - 10, "WS { open, rev }", "lbl");

  // 5 -> 6 (user action)
  arrow(`M${COL[1] + BW} ${yBr + BH / 2} H${COL[2] - 8}`);
  label(gx(1), yBr + BH / 2 - 12, "action", "lbl");

  // 6 -> 7 (write message down over WS)
  arrow(`M${cx(2) - 16} ${yBr + BH} V${ySvA - 8}`);
  label(cx(2) - 22, wireY + 11, "WS write", "lbl r");

  // 7 -> 6 (done / refusal reply back to writer alone, dashed)
  arrow(`M${cx(2) + 16} ${ySvA} V${yBr + BH + 8}`, "ad", "hd");
  label(cx(2) + 23, wireY - 9, "{ done } /", "lbl l");
  label(cx(2) + 23, wireY + 11, "{ no } refusal", "lbl l");

  // 7 -> 8 (authorized write)
  arrow(`M${cx(2)} ${ySvA + BH} V${ySvB - 8}`);
  label(cx(2) + 8, ySvA + BH + 20, "write as who", "lbl l");

  // 7 -> 10 (stale rev resync shortcut)
  arrow(`M${COL[2] + BW} ${ySvA + BH / 2} H${COL[3] - 8}`, "ad", "hd");
  label(gx(2), ySvA + BH / 2 - 13, "stale rev", "lbl");
  label(gx(2), ySvA + BH / 2 + 12, "→ whole", "lbl");

  // 8 -> 9 (committed touched tables)
  arrow(`M${COL[2] + BW} ${ySvB + BH / 2} H${COL[3] - 8}`);
  label(gx(2), ySvB + BH / 2 - 12, "touched", "lbl");

  // 9 -> 10 (per-doc deltas)
  arrow(`M${cx(3)} ${ySvB} V${ySvA + BH + 8}`);
  label(cx(3) + 8, ySvA + BH + 20, "delta + rev", "lbl l");

  // 10 -> 11 (publish up to browser)
  arrow(`M${cx(3)} ${ySvA} V${yBr + BH + 8}`);
  label(cx(3) + 8, wireY - 9, "WS delta", "lbl l");
  label(cx(3) + 8, wireY + 11, "(or whole doc)", "lbl l");

  // 10 -> Other subscribed pages (fan-out)
  arrow(`M${COL[3] + BW} ${ySvA + BH / 2} H${COL[4] - 8}`, "ad", "hd");
  label(gx(3), ySvA + BH / 2 - 12, "fan-out", "lbl");

  // 11 -> 12 (DOM attrs/children changed)
  arrow(`M${COL[3] + BW} ${yBr + BH / 2} H${COL[4] - 8}`);
  label(gx(3), yBr + BH / 2 - 12, "data-*", "lbl");

  // 12 -> 6 (steady-state loop back along top of Browser lane)
  const brLoopY = brY + 21;
  arrow(`M${cx(4)} ${yBr} V${brLoopY} H${cx(2)} V${yBr - 8}`);
  label((cx(4) + cx(2)) / 2, brLoopY - 10, "↻ next user write (steady-state loop 6 → 12)", "lbl");

  // MCP callout <- 3 (read) and -> 8 (write)
  arrow(`M${COL[0] + BW} ${ySvB + 76} H${COL[1] - 8}`, "ad", "hd");
  label(gx(0), ySvB + 65, "read", "lbl");
  arrow(`M${COL[1] + BW} ${ySvB + 76} H${COL[2] - 8}`, "ad", "hd");
  label(gx(1), ySvB + 65, "write", "lbl");

  // Clock/external -> 9
  arrow(`M${COL[4]} ${ySvB + BH / 2} H${COL[3] + BW + 8}`, "ad", "hd");
  label(gx(3), ySvB + BH / 2 - 12, "re-check", "lbl");

  // =========================================================================
  // 2. THE BUILDING LOOP (BLANK) — Live App vs Isolated Copies + Person Gate
  // =========================================================================
  const blTop = svY + svH + 42;
  out.push(
    `<text class="sec l" x="30" y="${blTop}">The building loop — Blank (grows an app live via assemblies; rides runtime 6–8 &amp; 10–12)</text>`,
  );

  const blBoxY = blTop + 18;
  const blRow1 = blBoxY + 64;
  const blRow2 = blRow1 + BH + 82;
  const blH = blRow2 + BH + 26 - blBoxY;

  out.push(`<rect class="lane" x="24" y="${blBoxY}" width="${W - 48}" height="${blH}" rx="12"/>`);
  out.push(`<text class="lane-t" transform="translate(42,${blBoxY + blH / 2}) rotate(-90)">BLANK</text>`);

  // Isolated in-memory copy enclosure around 3 (trial), 4 (frame), and Agent in Preview
  // Banner is right-aligned over Agent in Preview so zero vertical return stems cross its text
  const isoX = COL[2] - 14;
  const isoY = blRow1 - 24;
  const isoW = COL[4] + BW + 14 - isoX;
  const isoH = BH + 40;
  out.push(`<rect class="iso" x="${isoX}" y="${isoY}" width="${isoW}" height="${isoH}" rx="12"/>`);
  out.push(
    `<text class="iso-t r" x="${isoX + isoW - 14}" y="${isoY + 12}">ISOLATED IN-MEMORY COPIES — NOTHING LIVE CHANGES</text>`,
  );

  // Row 1: 1, 2, 3, 4 + Agent in Preview
  phaseBox("stands", COL[0], blRow1);
  phaseBox("assembly", COL[1], blRow1);
  phaseBox("trial", COL[2], blRow1);
  phaseBox("frame", COL[3], blRow1);
  callout(COL[4], blRow1, "Agent in Preview", [
    "optional private trial ID",
    "joins same copy over MCP",
    "live relay · no approve/members",
  ]);

  // Row 2: 6 (App, again), 5 (Approval — human gate) + Rides runtime callout
  phaseBox("app-again", COL[1], blRow2);
  phaseBox("approve", COL[3], blRow2);
  callout(COL[4], blRow2, "Rides runtime loop", [
    "2 & 5 write doc_assemblies (6–8)",
    "6 publishes doc_code (10–12)",
    "revert: { revert: 1 } assembly",
  ]);

  // --- Building Loop arrows ---
  // 1 -> 2
  arrow(`M${COL[0] + BW} ${blRow1 + BH / 2} H${COL[1] - 8}`);
  label(gx(0), blRow1 + BH / 2 - 12, "code", "lbl");

  // 2 -> 3 (place label cleanly outside the isolated-copy border at COL[2] - 14)
  arrow(`M${COL[1] + BW} ${blRow1 + BH / 2} H${COL[2] - 8}`);
  label(COL[1] + BW + 17, blRow1 + BH / 2 - 12, "draft", "lbl");

  // 3 -> 4
  arrow(`M${COL[2] + BW} ${blRow1 + BH / 2} H${COL[3] - 8}`);
  label(gx(2), blRow1 + BH / 2 - 12, "passes", "lbl");

  // 4 <-> Agent in Preview (bidirectional MCP trial read/write & live relay)
  arrow(`M${COL[4] - 7} ${blRow1 + BH / 2} H${COL[3] + BW + 7}`, "ad", "hd", "hd-s");
  label(gx(3), blRow1 + BH / 2 - 12, "trial ID", "lbl");

  // Fail / iterate return from 3 and 4 back to 2 along top of Blank lane (text sits cleanly above line)
  const retY = blBoxY + 24;
  arrow(`M${cx(3)} ${blRow1} V${retY} H${cx(1)} V${blRow1 - 8}`, "ad", "hd");
  out.push(`<path class="ad" d="M${cx(2)} ${blRow1} V${retY}"/>`);
  label((cx(1) + cx(3)) / 2, retY - 10, "trial fails or preview edit → revise draft (draft++)", "lbl");

  // 4 -> 5 (Person previews then approves, exiting isolated copy enclosure)
  arrow(`M${cx(3)} ${blRow1 + BH} V${blRow2 - 8}`);
  label(cx(3) + 10, blRow1 + BH + 34, "previewed (seen)", "lbl l");
  label(cx(3) + 10, blRow1 + BH + 49, "→ person clicks Approve", "lbl l");

  // 3 -> 5 subtle shortcut (draft 1 on current version may skip 4)
  arrow(`M${cx(2) + 46} ${blRow1 + BH} V${blRow2 + 24} H${COL[3] - 8}`, "ad", "hd");
  label(cx(2) + 54, blRow1 + BH + 38, "draft 1 on current v", "lbl l");
  label(cx(2) + 54, blRow1 + BH + 53, "(edits/behind require 4)", "lbl l");

  // 5 -> 6 (atomic tx)
  arrow(`M${COL[3]} ${blRow2 + BH / 2 + 12} H${COL[1] + BW + 8}`);
  label((COL[1] + BW + COL[3]) / 2, blRow2 + BH / 2 - 2, "atomic tx: run-once SQL + live files + v++", "lbl");

  // 6 -> 1 (loop back to app as it stands)
  arrow(`M${COL[1]} ${blRow2 + BH / 2} H${cx(0)} V${blRow1 + BH + 8}`);
  label(cx(0) + 10, blRow1 + BH + 42, "↻ next assembly", "lbl l");

  // 6 -> 3 (re-test other waiting assemblies; text sits cleanly above dashed line)
  const retestY = blRow1 + BH + 44;
  arrow(`M${cx(1) + 48} ${blRow2} V${retestY} H${cx(2) - 24} V${blRow1 + BH + 8}`, "ad", "hd");
  label((cx(1) + 48 + cx(2) - 24) / 2, retestY - 10, "re-test waiting drafts", "lbl");

  // =========================================================================
  // 3. BESIDE THE LOOPS (3×2 roomy grid showing exact phase plug-ins + todos)
  // =========================================================================
  const sideTop = blBoxY + blH + 40;
  out.push(
    `<text class="sec l" x="30" y="${sideTop}">Beside the loops — cross-cutting pieces &amp; where they plug in</text>`,
  );

  const sw = (W - 60 - 2 * 18) / 3;
  const sh = 94;
  let y = sideTop + 16;
  for (let r = 0; r < beside.length; r += 3) {
    const row = beside.slice(r, r + 3);
    row.forEach((b, c) => {
      const x = 30 + c * (sw + 18);
      const mid = x + sw / 2;
      const nums = b.slugs.flatMap((s) => open.get(s) ?? []);
      const note = BESIDE_NOTE[b.slugs[0]!]!;
      out.push(`<g class="side"><rect x="${x}" y="${y}" width="${sw}" height="${sh}" rx="9"/>`);
      out.push(
        `<text class="h" x="${mid}" y="${y + 22}">${esc(b.title)} <tspan class="slug">(${b.slugs.join(", ")})</tspan></text>`,
      );
      out.push(`<text class="xf" x="${mid}" y="${y + 45}">${esc(note)}</text>`);
      if (nums.length) {
        pill(mid, y + 72, badge(nums));
      } else {
        out.push(`<text class="slug" x="${mid}" y="${y + 72}">no open todos</text>`);
      }
      out.push("</g>");
    });
    y += sh + 16;
  }

  const H = y + 32;
  out.push(
    `<text class="foot l" x="30" y="${H - 16}">Generated from docs/spec.md &amp; docs/open.md. Badges show open todos; solid arrows show primary flow, dashed show branches/relays.</text>`,
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-labelledby="t d">
<title id="t">catboat's two loops (docs/spec.md), ${loops.map((l) => l.boxes.length).join(" phases and ")} phases — steps, transforms, boundaries, and open todos</title>
<desc id="d">The runtime loop split across Browser and Server+DocStore (SSR open, WebSocket write/sync loop, multiplayer fan-out, and MCP door entry); the building loop (Blank) with isolated in-memory trial and preview copies and the person-only approval gate; and the seven cross-cutting pieces beside the loops.</desc>
<style>
text{font-family:system-ui,-apple-system,sans-serif;text-anchor:middle;dominant-baseline:central}
.l{text-anchor:start} .r{text-anchor:end}
.title{font-size:17px;font-weight:700} .sec{font-size:13px;font-weight:600;fill:#3F3E3A}
.k{font-size:12px} .h{font-size:12.6px;font-weight:650} .nh{font-size:12.4px;font-weight:600}
.xf{font-size:11px} .slug{font-size:10.5px;opacity:.68;font-weight:400}
.lbl{font-size:10.5px;fill:#5F5E5A} .foot{font-size:11px;fill:#6E6D68}
.lane{fill:#F8F8F6;stroke:#E2E1DC;stroke-width:1.2} .lane-sv{fill:#F4F4F8}
.lane-t{font-size:11px;font-weight:700;letter-spacing:1.6px;fill:#7A7974}
.wire{stroke:#D0CFC9;stroke-width:1;stroke-dasharray:4 4}
.iso{fill:#F5F3FF;fill-opacity:.45;stroke:#8B5CF6;stroke-width:1.25;stroke-dasharray:6 4}
.iso-t{font-size:10px;font-weight:700;letter-spacing:.8px;fill:#6D28D9}
rect{stroke-width:1.2} #bg{fill:#fff}
.a{fill:none;stroke:#6E6D68;stroke-width:1.6} .ad{fill:none;stroke:#9B9A94;stroke-width:1.3;stroke-dasharray:5 3.5}
#h path{fill:#6E6D68} #hd path,#hd-s path{fill:#9B9A94}
.app rect{fill:#E1F5EE;stroke:#0F6E56} .app text{fill:#085041}
.ls rect{fill:#EEEDFE;stroke:#534AB7} .ls text{fill:#3C3489}
.human rect{fill:#FEF3C7;stroke:#B45309;stroke-width:1.7} .human text{fill:#78350F}
.side rect{fill:#F1EFE8;stroke:#787771} .side text{fill:#3F3E3A}
.note rect{fill:#FFFFFF;stroke:#B8B7B0;stroke-dasharray:4 3} .note text{fill:#4F4E4A}
.todo-bg{fill:#1F2937;fill-opacity:.09;stroke:none} .todo-t{font-size:10.5px;font-weight:600}
svg>text.t{fill:#1F1F1E}
@media (prefers-color-scheme:dark){
  #bg{fill:#191918}
  .lane{fill:#222220;stroke:#3A3A36} .lane-sv{fill:#202026}
  .lane-t{fill:#9C9B94} .wire{stroke:#464640} .sec{fill:#D6D5CE} .lbl{fill:#A8A7A0} .foot{fill:#8E8D86}
  .iso{fill:#2E1065;fill-opacity:.3;stroke:#A78BFA} .iso-t{fill:#C4B5FD}
  .a{stroke:#B4B2A9} .ad{stroke:#7F7E78} #h path{fill:#B4B2A9} #hd path,#hd-s path{fill:#7F7E78}
  .app rect{fill:#085041;stroke:#5DCAA5} .app text{fill:#E1F5EE}
  .ls rect{fill:#312A75;stroke:#AFA9EC} .ls text{fill:#EEEDFE}
  .human rect{fill:#5C2806;stroke:#F59E0B} .human text{fill:#FEF3C7}
  .side rect{fill:#2F2F2C;stroke:#8E8D86} .side text{fill:#ECEBE4}
  .note rect{fill:#262624;stroke:#6E6D68} .note text{fill:#D6D5CE}
  .todo-bg{fill:#FFFFFF;fill-opacity:.14}
  svg>text.t{fill:#F1EFE8}
}
</style>
<rect id="bg" width="100%" height="100%"/>
<defs>
  <marker id="h" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" refX="0" refY="4" orient="auto"><path d="M0 0L8 4L0 8z"/></marker>
  <marker id="hd" markerUnits="userSpaceOnUse" markerWidth="7" markerHeight="7" refX="0" refY="3.5" orient="auto"><path d="M0 0L7 3.5L0 7z"/></marker>
  <marker id="hd-s" markerUnits="userSpaceOnUse" markerWidth="7" markerHeight="7" refX="7" refY="3.5" orient="auto"><path d="M7 0L0 3.5L7 7z"/></marker>
</defs>
<text class="title l t" x="30" y="24">catboat &amp; blank — steps, transforms &amp; boundaries</text>
${out.join("\n")}
</svg>
`;
}

/** The picture as the spec and the todos say it now: `bun run phases` writes it to `docs/spec.svg`. */
export const drawn = async () => {
  const at = (p: string) => new URL(p, import.meta.url);
  return draw(await Bun.file(at("spec.md")).text(), await Bun.file(at("open.md")).text());
};
