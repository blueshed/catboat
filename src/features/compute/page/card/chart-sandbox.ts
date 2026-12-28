// Runs the code in a code cell, apart from the page, and gives the numbers it yields, to be drawn.
//
// A member writes this code, so it must reach nothing of the page's. It runs in a worker, inside a frame with an origin of its
// own (`sandbox="allow-scripts"`), which has no cookie, page or store of the member's. The frame's policy lets it load nothing
// (`default-src 'none'`), and a worker has the policy of the frame that starts it. The frame is taken away once it answers,
// or after a second. What comes back is used only if it is a list of numbers.
//
//   the page   sends the code to the frame (`runCode`)
//   the frame  starts a worker on it, and passes back what that says (`FRAME_SCRIPT`)
//   the worker runs the code as a generator's body, and says what it yields (`workerScript`)
import { sha256Base64 } from "../../../../runtime/page/shell/sha256.ts";

export const WAIT = 1000;
export const MOST = 10_000;

const FRAME_SCRIPT =
  `onmessage = (e) => { const url = URL.createObjectURL(new Blob([e.data], { type: "text/javascript" })); let w;` +
  ` const said = (m) => { w?.terminate(); URL.revokeObjectURL(url); parent.postMessage(m, "*"); };` +
  ` try { w = new Worker(url); } catch (x) { return said({ fails: String(x?.message ?? x) }); }` +
  ` w.onmessage = (m) => said(m.data);` +
  ` w.onerror = (m) => { m.preventDefault(); said({ fails: m.message }); }; };`;

/** The frame's script, as a content security policy names it (`'sha256-…'`). Preview's policy names it too, as a frame takes
 * on the policy of the page it is in. */
export const RUNS = `sha256-${sha256Base64(FRAME_SCRIPT)}`;

const workerScript = (code: string) =>
  `const out = [];\nfor (const y of (function* () {\n${code}\n})()) {\n` +
  `  if (typeof y !== "number" || !Number.isFinite(y)) throw new Error("it yielded " + String(y) + ", not a number");\n` +
  `  if (out.push(y) > ${MOST}) throw new Error("it yielded more than ${MOST} numbers");\n}\npostMessage({ series: out });`;

/** Run code, and give the numbers it yields. It is refused with why where the code throws, runs too long, or yields something
 * else. Once `stop` is aborted, as the card it is for is drawn again or goes, the code stops and nothing is ever answered. */
export function runCode(code: string, stop?: AbortSignal): Promise<number[]> {
  return new Promise((resolve, reject) => {
    if (stop?.aborted) return;
    const frame = Object.assign(document.createElement("iframe"), { hidden: true, title: "a code cell, running" });
    frame.setAttribute("sandbox", "allow-scripts");

    const end = () => {
      clearTimeout(timer);
      removeEventListener("message", onMessage);
      stop?.removeEventListener("abort", end);
      frame.remove();
    };
    const fail = (why: string) => {
      end();
      reject(new Error(why));
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow) return;
      const { series, fails } = (e.data ?? {}) as { series?: unknown; fails?: unknown };
      if (fails !== undefined) return fail(typeof fails === "string" && fails ? fails : "it failed, and said not why");
      if (!Array.isArray(series) || series.length > MOST || !areNumbers(series))
        return fail("what came back isn't a list of numbers");
      end();
      resolve(series);
    };

    const timer = setTimeout(() => fail(`it ran longer than ${WAIT / 1000} s`), WAIT);
    stop?.addEventListener("abort", end, { once: true });
    addEventListener("message", onMessage);
    frame.addEventListener("load", () => frame.contentWindow?.postMessage(workerScript(code), "*"), { once: true });
    frame.srcdoc =
      `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; ` +
      `script-src '${RUNS}'; worker-src blob:"><script>${FRAME_SCRIPT}</script>`;
    document.body.append(frame);
  });
}

/** Whether a list holds numbers alone. `Array.from` gives a hole in it as undefined, which is no number, where `every` alone
 * would pass it over. */
export const areNumbers = (list: unknown[]): list is number[] =>
  Array.from(list).every((one) => typeof one === "number" && Number.isFinite(one));
