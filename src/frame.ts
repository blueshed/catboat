// The page inside a frame trying an assembly (`catboat/an-assembly`): a frame of no origin of its own, with
// nothing of the page that holds it but what it is told. Its socket is that page: what it says is passed on,
// marked as the assembly's, and what is said to it is passed back. So it is drawn from a copy of the store with the
// assembly made, and its docs and their elements are catboat's as anywhere.
import "./relay.ts";

// Relay must replace globalThis.WebSocket BEFORE catboat-doc upgrades existing <catboat-doc> elements; dynamic
// imports guarantee relay.ts runs first even when Bun.build code-splits shared chunks (todos 243, 272).
const [{ CatboatDoc }, , { order, page, Part, ready }] = await Promise.all([
  import("./catboat-doc.ts"),
  import("./said.ts"),
  import("./code.ts"),
  import("./the-members.ts"),
]);

// A link to a place in the page (`#/list/1`) is read against the page that holds the frame, which has an
// address; the frame has none, so followed it would leave the frame for that page. It moves within it instead.
addEventListener("click", (e) => {
  const a = e.composedPath().find((n): n is HTMLAnchorElement => n instanceof HTMLAnchorElement);
  const href = a?.getAttribute("href");
  if (!href?.startsWith("#") || e.defaultPrevented) return;
  e.preventDefault();
  location.hash = href;
});

// What fails as the page runs with the assembly: a script that throws, a promise refused, a web component that
// won't load, a doc refused (its copy gone: review 041), or a page element never defined (todo 271). Once every
// doc it opened is said whole, all planned ES modules have settled, and at the page's first idle, it reports to the
// parent assembly row: whether it runs, what failed, and the order its scripts loaded in.
const failed: string[] = [];
addEventListener("error", (e) => {
  const { message, filename } = e as ErrorEvent;
  const from = filename?.slice(filename.lastIndexOf("/") + 1);
  failed.push(`${from ? `${from}: ` : ""}${message.replace(/^Uncaught /, "")}`);
});
addEventListener("unhandledrejection", (e) => {
  const why = (e as PromiseRejectionEvent).reason;
  failed.push(String(why?.message ?? why));
});
addEventListener(
  "no",
  (e) =>
    (e.target instanceof Part ||
      e.target instanceof CatboatDoc ||
      (e.target as Element | null)?.localName === "a-plan") &&
    failed.push((e as CustomEvent).detail),
);
let said = false;
const idle = globalThis.requestIdleCallback ?? ((then: () => void) => setTimeout(then));
addEventListener(
  "opened",
  () =>
    void Promise.resolve()
      .then(() => ready())
      .then(() =>
        idle(() => {
          if (said) return;
          said = true;
          // Check that the page element placed for this path was actually defined when page scripts ran (todo 271)
          const tag = page();
          const ran = order();
          if (tag && ran.some((n) => n.endsWith("-page.js")) && !customElements.get(tag))
            failed.push(`nothing defined <${tag}> for this page`);
          // each once, and how often, as one thing that fails for every row it draws is one fault
          const times = new Map<string, number>();
          for (const f of failed) times.set(f, (times.get(f) ?? 0) + 1);
          parent.postMessage({ ran: [...times].map(([f, n]) => (n > 1 ? `${f} (${n} times)` : f)), order: ran }, "*");
        }),
      ),
);
