// The page inside a frame trying an assembly (`catboat/an-assembly`): a frame of no origin of its own, with
// nothing of the page that holds it but what it is told. Its socket is that page: what it says is passed on,
// marked as the assembly's, and what is said to it is passed back. So it is drawn from a copy of the store with the
// assembly made, and its docs and their elements are catboat's as anywhere.
import "./relay.ts";
import { CatboatDoc } from "./catboat-doc.ts";
import "./said.ts";
import { order, Part } from "./code.ts";
import "./the-members.ts";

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
// won't run, a doc refused (its copy gone: review 041). Once every doc it opened is said whole, and then at the page's first idle, it is said to the assembly: it
// runs, or what failed, and the order its scripts ran in. Nothing said means the page never got so far.
const failed: string[] = [];
addEventListener("error", (e) => {
  const { message, filename } = e as ErrorEvent;
  // named by the script it came from (each is run under its name), in the words a person reads
  const from = filename?.slice(filename.lastIndexOf("/") + 1);
  failed.push(`${from ? `${from}: ` : ""}${message.replace(/^Uncaught /, "")}`);
});
addEventListener("unhandledrejection", (e) => {
  const why = (e as PromiseRejectionEvent).reason;
  failed.push(String(why?.message ?? why));
});
addEventListener(
  "no",
  (e) => (e.target instanceof Part || e.target instanceof CatboatDoc) && failed.push((e as CustomEvent).detail),
);
let said = false;
const idle = globalThis.requestIdleCallback ?? ((then: () => void) => setTimeout(then));
addEventListener("opened", () =>
  idle(() => {
    if (said) return;
    said = true;
    // each once, and how often, as one thing that fails for every row it draws is one fault
    const times = new Map<string, number>();
    for (const f of failed) times.set(f, (times.get(f) ?? 0) + 1);
    parent.postMessage({ ran: [...times].map(([f, n]) => (n > 1 ? `${f} (${n} times)` : f)), order: order() }, "*");
  }),
);
