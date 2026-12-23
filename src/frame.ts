// The page inside a frame trying an assembly (`catboat/an-assembly`): a frame of no origin of its own, with
// nothing of the page that holds it but what it is told. Its `parent` is a document that lets it navigate nowhere and
// passes messages between it and that page (`confined`). Its socket is that page: what it says is passed on, marked as
// the assembly's, and what is said to it is passed back. So it is drawn from a copy of the store with the assembly made,
// and its docs and their elements are catboat's as anywhere.
import { pendingOpens } from "./relay.ts";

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

// Install all monitoring listeners BEFORE importing catboat-doc so an early `opened` or fault during parallel
// bootstrap can never be missed (review 056, finding 5).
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

// Relay has already replaced globalThis.WebSocket; dynamic imports guarantee relay.ts ran before catboat-doc
// upgrades existing <catboat-doc> elements even under code splitting (todos 243, 272). Register `opened` BEFORE
// awaiting so an early `opened` during parallel bootstrap is never missed (review 056, finding 5).
const imports = Promise.all([
  import("./catboat-doc.ts"),
  import("./said.ts"),
  import("./code.ts"),
  import("./the-members.ts"),
  import("./the-undo.ts"),
]);

let said = false;
const idle = globalThis.requestIdleCallback ?? ((then: () => void) => setTimeout(then));
addEventListener("opened", () => {
  if (said) return;
  void imports.then(([, , { order, page, planGeneration, ready }]) =>
    Promise.resolve()
      .then(() => ready())
      .then(() => {
        const gen = planGeneration();
        idle(() => {
          // Recheck that no slow doc opened during module evaluation is still pending and no newer plan arrived
          // before reporting final status (review 056, finding 5).
          if (said || pendingOpens() > 0 || planGeneration() !== gen) return;
          said = true;
          // Check that this route's page element was defined when scripts ran: catches both missing `<home-page>` from
          // `main.js` and `home-page.js`, while allowing intentionally blank apps (`ran = []`) and partial builds that
          // only define a `*-page.js` for a different route (todo 271; review 056, finding 9).
          const tag = page();
          const ran = order();
          const otherRouteOnly = tag != null && ran.some((n) => n.endsWith("-page.js")) && !ran.includes(`${tag}.js`);
          if (tag && ran.length > 0 && !otherRouteOnly && !customElements.get(tag))
            failed.push(`nothing defined <${tag}> for this page`);
          // each once, and how often, as one thing that fails for every row it draws is one fault
          const times = new Map<string, number>();
          for (const f of failed) times.set(f, (times.get(f) ?? 0) + 1);
          const report = { ran: [...times].map(([f, n]) => (n > 1 ? `${f} (${n} times)` : f)), order: ran };
          post(report);
        });
      }),
  );
});
await imports;
