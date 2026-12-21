// What a code cell yields (`the-cells`), worked out apart from the page, to be drawn and for nothing else. Its code is a
// generator's body; it runs in a worker started in a frame of its own (`sandbox="allow-scripts"`: an origin of its own,
// so no cookie, page or store of the member's), whose policy lets it reach nothing (`default-src 'none'`), a worker
// inheriting it. The frame is taken away once it answers, or after a second, its worker with it. What comes back is
// drawn only if it is a list of numbers; nothing else reads it, so code a member writes changes no app: an app's code
// still arrives by an assembly.
export const WAIT = 1000;
export const MOST = 10_000;

/** In the frame: start the worker on the code the page sends, and pass back what it says. */
const RUNNER =
  `onmessage = (e) => { const w = new Worker(URL.createObjectURL(new Blob([e.data], { type: "text/javascript" })));` +
  ` w.onmessage = (m) => parent.postMessage(m.data, "*");` +
  ` w.onerror = (m) => { m.preventDefault(); parent.postMessage({ fails: m.message }, "*"); }; };`;

/** In the worker: the code, as a generator's body, and what it yields, a number at a time, up to the most. */
const worker = (code: string) =>
  `const out = [];\nfor (const y of (function* () {\n${code}\n})()) {\n` +
  `  if (typeof y !== "number" || !Number.isFinite(y)) throw new Error("it yielded " + String(y) + ", not a number");\n` +
  `  if (out.push(y) > ${MOST}) throw new Error("it yielded more than ${MOST} numbers");\n}\npostMessage({ series: out });`;

const hashed = (async () => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(RUNNER));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
})();

/** The numbers the code yields, or why there are none: what it threw, that it ran too long, or that what came back
 * isn't a list of numbers. */
export async function series(code: string): Promise<number[]> {
  const hash = await hashed;
  return new Promise((done, failed) => {
    const frame = Object.assign(document.createElement("iframe"), { hidden: true, title: "a code cell, running" });
    frame.setAttribute("sandbox", "allow-scripts");
    const end = (then: () => void) => {
      clearTimeout(timer);
      removeEventListener("message", heard);
      frame.remove();
      then();
    };
    const timer = setTimeout(() => end(() => failed(new Error(`it ran longer than ${WAIT / 1000} s`))), WAIT);
    const heard = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow) return;
      const { series: numbers, fails } = (e.data ?? {}) as { series?: unknown; fails?: unknown };
      if (fails !== undefined) return end(() => failed(new Error(fails as string)));
      if (
        Array.isArray(numbers) &&
        numbers.length <= MOST &&
        numbers.every((y) => typeof y === "number" && Number.isFinite(y))
      )
        return end(() => done(numbers as number[]));
      end(() => failed(new Error("what came back isn't a list of numbers")));
    };
    addEventListener("message", heard);
    frame.addEventListener("load", () => frame.contentWindow?.postMessage(worker(code), "*"), { once: true });
    frame.srcdoc =
      `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; ` +
      `script-src 'sha256-${hash}'; worker-src blob:"><script>${RUNNER}</script>`;
    document.body.append(frame);
  });
}
