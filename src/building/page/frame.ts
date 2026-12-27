// The page inside a frame trying an assembly (`catboat/an-assembly`): a frame of no origin of its own, with
// nothing of the page that holds it but what it is told. Its `parent` is a document that lets it navigate nowhere and
// passes messages between it and that page (`confined`). Its socket is that page: what it says is passed on, marked as
// the assembly's, and what is said to it is passed back. So it is drawn from a copy of the store with the assembly made,
// and its docs and their elements are catboat's as anywhere.
import { pendingOpens } from "./frame-socket.ts";

const post = (msg: object) => {
  const draw = document.documentElement.dataset.draw;
  parent.postMessage(draw ? { draw, ...msg } : msg, "*");
};
post({ booted: 1 });
addEventListener("pagehide", () => post({ left: 1 }));

// A link to a place in the page (`#/list/1`) is read against the page that holds the frame, which has an
// address; the frame has none, so followed it would leave the frame for that page. It moves within it instead.
addEventListener("click", (e) => {
  const a = e.composedPath().find((n): n is HTMLAnchorElement => n instanceof HTMLAnchorElement);
  const href = a?.getAttribute("href");
  if (!href?.startsWith("#") || e.defaultPrevented) return;
  e.preventDefault();
  location.hash = href;
});

// heard from before catboat-doc is imported, so nothing that fails early is missed
const failed: string[] = [];
addEventListener("error", (e) => {
  const { message, filename } = e as ErrorEvent;
  const from = filename?.slice(filename.lastIndexOf("/") + 1);
  failed.push(`${from ? `${from}: ` : ""}${message.replace(/^Uncaught /, "")}`);
});
addEventListener("unhandledrejection", (e) => {
  const why: unknown = (e as PromiseRejectionEvent).reason;
  const message = (why as { message?: string | number | boolean } | null)?.message;
  failed.push(String(message ?? (why as string | number | boolean)));
});
const MONITORED = new Set(["catboat-doc", "a-plan", "a-style", "a-component"]);
addEventListener("no", (e) => {
  const name = (e.target as Element | null)?.localName;
  if (name && MONITORED.has(name)) failed.push((e as CustomEvent<string>).detail);
});

// Imported here, not above: `frame-socket.ts` has to have taken the place of `WebSocket` before catboat-doc draws the docs on
// the page, whatever order the build puts them in. They are waited for last, as `opened` may come before they are done.
const imports = Promise.all([
  import("../../runtime/page/catboat-doc.ts"),
  import("../../runtime/page/shell/said.ts"),
  import("./code.ts"),
  import("../../features/people/members/page/the-members.ts"),
  import("../../features/history/undo/page/the-undo.ts"),
]);

let said = false;
const idle = globalThis.requestIdleCallback ?? ((then: () => void) => setTimeout(then));
/** Say what ran here and what failed, once every doc is said and every script has run. */
async function report() {
  if (said) return;
  const [, , { order, page, planGeneration, ready }] = await imports;
  await ready();
  const gen = planGeneration();
  idle(() => {
    // a doc a script opened may not have been said yet, or more scripts have come: this is heard again then
    if (said || pendingOpens() > 0 || planGeneration() !== gen) return;
    said = true;
    const [tag, ran] = [page(), order()];
    const pages = ran.filter((name) => name.endsWith("-page.js"));
    // scripts ran, and none defined this page's element: said, unless they draw only pages at other paths
    if (tag && ran.length && (!pages.length || pages.includes(`${tag}.js`)) && !customElements.get(tag))
      failed.push(`nothing defined <${tag}> for this page`);
    // each once, and how often, as one thing that fails for every row it draws is one fault
    const times = new Map<string, number>();
    for (const f of failed) times.set(f, (times.get(f) ?? 0) + 1);
    post({ ran: [...times].map(([f, n]) => (n > 1 ? `${f} (${n} times)` : f)), order: ran });
  });
}
addEventListener("opened", () => void report());
await imports;
