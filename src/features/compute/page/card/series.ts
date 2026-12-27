// What a code cell yields (`src/features/compute/page/the-cell.ts`), worked out apart from the page, to be drawn and for nothing else. Its code is a
// generator's body; it runs in a worker started in a frame of its own (`sandbox="allow-scripts"`: an origin of its own,
// so no cookie, page or store of the member's), whose policy lets it reach nothing (`default-src 'none'`), a worker
// inheriting it. The frame is taken away once it answers, or after a second, its worker with it. What comes back is
// drawn only if it is a list of numbers; nothing else reads it, so code a member writes changes no app: an app's code
// still arrives by an assembly.
import { sha256Base64 } from "../../../../runtime/page/shell/sha256.ts";

export const WAIT = 1000;
export const MOST = 10_000;

/** In the frame: start the worker on the code the page sends, pass back what it says, and end it; one that can't be
 * started says why. */
const RUNNER =
  `onmessage = (e) => { const url = URL.createObjectURL(new Blob([e.data], { type: "text/javascript" })); let w;` +
  ` const said = (m) => { w?.terminate(); URL.revokeObjectURL(url); parent.postMessage(m, "*"); };` +
  ` try { w = new Worker(url); } catch (x) { return said({ fails: String(x?.message ?? x) }); }` +
  ` w.onmessage = (m) => said(m.data);` +
  ` w.onerror = (m) => { m.preventDefault(); said({ fails: m.message }); }; };`;

/** The runner, named in a policy (`'sha256-…'`): the frame's own, and Preview's, whose policy the frame takes too. */
export const RUNS = `sha256-${sha256Base64(RUNNER)}`;

/** In the worker: the code, as a generator's body, and what it yields, a number at a time, up to the most. */
const worker = (code: string) =>
  `const out = [];\nfor (const y of (function* () {\n${code}\n})()) {\n` +
  `  if (typeof y !== "number" || !Number.isFinite(y)) throw new Error("it yielded " + String(y) + ", not a number");\n` +
  `  if (out.push(y) > ${MOST}) throw new Error("it yielded more than ${MOST} numbers");\n}\npostMessage({ series: out });`;

/** The numbers the code yields, or why there are none: what it threw, that it ran too long, or that what came back
 * isn't a list of numbers. Stopped (`stop`), as the card that asked is drawn again or goes, its frame goes at once, and
 * it is answered never. */
export function series(code: string, stop?: AbortSignal): Promise<number[]> {
  return new Promise((done, failed) => {
    if (stop?.aborted) return;
    const frame = Object.assign(document.createElement("iframe"), { hidden: true, title: "a code cell, running" });
    frame.setAttribute("sandbox", "allow-scripts");
    const end = (then: () => void) => {
      clearTimeout(timer);
      removeEventListener("message", heard);
      stop?.removeEventListener("abort", ended);
      frame.remove();
      then();
    };
    const ended = () => end(() => undefined);
    stop?.addEventListener("abort", ended, { once: true });
    const timer = setTimeout(() => end(() => failed(new Error(`it ran longer than ${WAIT / 1000} s`))), WAIT);
    const heard = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow) return;
      const { series: numbers, fails } = (e.data ?? {}) as { series?: unknown; fails?: unknown };
      if (fails !== undefined)
        return end(() => failed(new Error(typeof fails === "string" && fails ? fails : "it failed, and said not why")));
      // a list's holes are read as nothing, which isn't a number
      if (
        Array.isArray(numbers) &&
        numbers.length <= MOST &&
        Array.from(numbers as unknown[]).every((y) => typeof y === "number" && Number.isFinite(y))
      )
        return end(() => done(numbers as number[]));
      end(() => failed(new Error("what came back isn't a list of numbers")));
    };
    addEventListener("message", heard);
    frame.addEventListener("load", () => frame.contentWindow?.postMessage(worker(code), "*"), { once: true });
    frame.srcdoc =
      `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; ` +
      `script-src '${RUNS}'; worker-src blob:"><script>${RUNNER}</script>`;
    document.body.append(frame);
  });
}
