// The script of the page in Preview's frame (`catboat/an-assembly`, `preview-page.ts`). The page is drawn as anywhere, by the same
// elements, but its socket is the page that holds the frame (`frame-socket.ts`), and its docs come from a copy of the store.
// Once the page has settled, this tells that page what failed in it, and which scripts ran.
import { pendingOpens } from "./frame-socket.ts";

/** Tell the page that holds the frame. `parent` is a document between the two, which passes messages on (`preview-page.ts`). */
const post = (message: object) => {
  const { draw } = document.documentElement.dataset;
  parent.postMessage(draw ? { draw, ...message } : message, "*");
};
post({ booted: 1 });
addEventListener("pagehide", () => post({ left: 1 }));

// A link to a place in the page (`#/list/1`) would be read against the address of the page that holds the frame, as the frame
// has none, and would leave it. So it is followed here.
addEventListener("click", (e) => {
  const link = e.composedPath().find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement);
  const href = link?.getAttribute("href");
  if (!href?.startsWith("#") || e.defaultPrevented) return;
  e.preventDefault();
  location.hash = href;
});

// What fails is gathered from the start, before anything that could fail is imported.
const failures: string[] = [];
addEventListener("error", (e) => {
  const { message, filename } = e as ErrorEvent;
  const file = filename?.slice(filename.lastIndexOf("/") + 1);
  failures.push(`${file ? `${file}: ` : ""}${message.replace(/^Uncaught /, "")}`);
});
addEventListener("unhandledrejection", (e) => {
  const reason: unknown = (e as PromiseRejectionEvent).reason;
  const message = (reason as { message?: string | number | boolean } | null)?.message;
  failures.push(String(message ?? (reason as string | number | boolean)));
});
/** The elements whose refusals are the page's own fault, and not a person's who tried something there. */
const PAGE_PARTS = new Set(["catboat-doc", "a-plan", "a-style", "a-component"]);
addEventListener("no", (e) => {
  const element = (e.target as Element | null)?.localName;
  if (element && PAGE_PARTS.has(element)) failures.push((e as CustomEvent<string>).detail);
});

// These draw the docs that are on the page, so they are imported here, once `frame-socket.ts` has replaced `WebSocket`: a build
// may put imports at the top in another order.
const imports = Promise.all([
  import("../../runtime/page/catboat-doc.ts"),
  import("../../runtime/page/shell/said.ts"),
  import("./code.ts"),
  import("../../features/people/members/page/the-members.ts"),
  import("../../features/history/undo/page/the-undo.ts"),
]);

let isReported = false;
const whenIdle = globalThis.requestIdleCallback ?? ((then: () => void) => setTimeout(then));

/** Say how the page runs, once every doc has come and every script has run. If a script then opens another doc, or more scripts
 * come, this is called again when those are in. */
async function report() {
  if (isReported) return;
  const [, , { order, page, planGeneration, ready }] = await imports;
  await ready();
  const generation = planGeneration();
  whenIdle(() => {
    if (isReported || pendingOpens() > 0 || planGeneration() !== generation) return;
    isReported = true;
    const [element, ran] = [page(), order()];
    if (element && isUndefined(element, ran)) failures.push(`nothing defined <${element}> for this page`);
    post({ ran: counted(failures), order: ran });
  });
}

/** Whether scripts ran, and none of them defined the element that draws this page. It is no fault where they draw only pages at
 * other paths. */
function isUndefined(element: string, ran: string[]) {
  const pages = ran.filter((name) => name.endsWith("-page.js"));
  const isExpected = ran.length > 0 && (!pages.length || pages.includes(`${element}.js`));
  return isExpected && !customElements.get(element);
}

/** Each failure once, with how often it came: what fails in every row of a list is one fault. */
function counted(all: string[]) {
  const times = new Map<string, number>();
  for (const failure of all) times.set(failure, (times.get(failure) ?? 0) + 1);
  return [...times].map(([failure, count]) => (count > 1 ? `${failure} (${count} times)` : failure));
}

// heard from now, as `opened` may come before the imports are done
addEventListener("opened", () => void report());
await imports;
