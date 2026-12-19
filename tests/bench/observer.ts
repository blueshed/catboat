// Reproducible headless Chrome benchmark comparing attributeChangedCallback (#due microtask) against a single
// shared MutationObserver on 1,000 and 5,000 custom elements applying a 1,000-element × 3-field delta (todo 251).
// Run: `bun tests/bench/observer.ts`
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const html = `<!doctype html><html><body><div id="root"></div><script type="module">
const tpl = document.createElement("template");
tpl.innerHTML = "<span part=a></span><span part=b></span><span part=c></span>";

let oldRenders = 0;
class OldThing extends HTMLElement {
  static observedAttributes = ["text", "count", "done"];
  root = this.attachShadow({ mode: "open" });
  #due = false;
  constructor() {
    super();
    this.root.append(tpl.content.cloneNode(true));
  }
  attributeChangedCallback() {
    if (this.#due) return;
    this.#due = true;
    queueMicrotask(() => {
      this.#due = false;
      if (this.isConnected) this.render();
    });
  }
  render() {
    oldRenders++;
    this.root.children[0].textContent = this.getAttribute("text") ?? "";
    this.root.children[1].textContent = this.getAttribute("count") ?? "";
    this.root.children[2].textContent = this.getAttribute("done") ?? "";
  }
}
customElements.define("old-thing", OldThing);

let newRenders = 0;
const dirty = new Set();
let scheduled = false;
const flush = () => {
  scheduled = false;
  for (const r of sharedObserver.takeRecords()) {
    if (r.attributeName?.startsWith("data-")) dirty.add(r.target);
  }
  for (const el of dirty) {
    dirty.delete(el);
    if (el.isConnected) el.render();
  }
};
const schedule = (el) => {
  dirty.add(el);
  if (!scheduled) {
    scheduled = true;
    queueMicrotask(flush);
  }
};
const sharedObserver = new MutationObserver((records) => {
  for (const r of records) {
    if (r.attributeName?.startsWith("data-")) dirty.add(r.target);
  }
  if (dirty.size) flush();
});

class NewThing extends HTMLElement {
  root = this.attachShadow({ mode: "open" });
  constructor() {
    super();
    this.root.append(tpl.content.cloneNode(true));
  }
  connectedCallback() {
    sharedObserver.observe(this, { attributes: true, attributeOldValue: true });
    schedule(this);
  }
  render() {
    newRenders++;
    this.root.children[0].textContent = this.getAttribute("data-text") ?? "";
    this.root.children[1].textContent = this.getAttribute("data-count") ?? "";
    this.root.children[2].textContent = this.getAttribute("data-done") ?? "";
  }
}
customElements.define("new-thing", NewThing);

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

async function measure(tag, prefix, total, delta, rounds = 10) {
  const root = document.getElementById("root");
  root.replaceChildren();
  oldRenders = 0;
  newRenders = 0;
  const frag = document.createDocumentFragment();
  const els = [];
  for (let i = 0; i < total; i++) {
    const el = document.createElement(tag);
    el.setAttribute("key", String(i));
    el.setAttribute(prefix + "text", "item " + i);
    el.setAttribute(prefix + "count", String(i));
    el.setAttribute(prefix + "done", "0");
    frag.append(el);
    els.push(el);
  }
  const tMount0 = performance.now();
  root.append(frag);
  await Promise.resolve();
  await Promise.resolve();
  const mountMs = performance.now() - tMount0;
  const mountRenders = tag === "old-thing" ? oldRenders : newRenders;
  await nextFrame();

  const times = [];
  const rendersPerRound = [];
  for (let r = 0; r < rounds; r++) {
    const before = tag === "old-thing" ? oldRenders : newRenders;
    const t0 = performance.now();
    for (let i = 0; i < delta; i++) {
      const el = els[i];
      el.setAttribute(prefix + "text", "item " + i + " r" + r);
      el.setAttribute(prefix + "count", String(i + r + 1));
      el.setAttribute(prefix + "done", r % 2 ? "1" : "0");
    }
    await Promise.resolve();
    await Promise.resolve();
    times.push(performance.now() - t0);
    rendersPerRound.push((tag === "old-thing" ? oldRenders : newRenders) - before);
    await nextFrame();
  }
  times.sort((a, b) => a - b);
  return {
    mountMs: +mountMs.toFixed(2),
    mountRenders,
    medianDeltaMs: +times[Math.floor(times.length / 2)].toFixed(2),
    deltaRendersPerRound: rendersPerRound[0],
  };
}

const results = {};
for (const total of [1000, 5000]) {
  results["old_" + total] = await measure("old-thing", "", total, 1000);
  results["new_" + total] = await measure("new-thing", "data-", total, 1000);
}
await fetch("/done", { method: "POST", body: JSON.stringify(results) });
</script></body></html>`;

let resolveResult!: (text: string) => void;
const resultPromise = new Promise<string>((r) => (resolveResult = r));

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    if (new URL(req.url).pathname === "/done") {
      resolveResult(await req.text());
      return new Response("ok");
    }
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
  },
});

try {
  const proc = Bun.spawn(
    [CHROME, "--headless=new", "--no-sandbox", "--disable-gpu", `http://localhost:${server.port}/`],
    { stdout: "pipe", stderr: "pipe" },
  );
  const raw = await resultPromise;
  proc.kill();
  await proc.exited;
  const r = JSON.parse(raw);
  console.log(JSON.stringify(r, null, 2));
  console.log("1000 delta ratio (new/old):", (r.new_1000.medianDeltaMs / r.old_1000.medianDeltaMs).toFixed(2) + "x");
  console.log("5000 delta ratio (new/old):", (r.new_5000.medianDeltaMs / r.old_5000.medianDeltaMs).toFixed(2) + "x");
} finally {
  await server.stop(true);
}
