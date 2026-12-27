// A page for the tests, in Bun: happy-dom's window and doc, with Bun's own fetch and WebSocket kept,
// so a page test speaks to the real server. `leave()` puts every global back, for the tests after.
import { GlobalRegistrator } from "@happy-dom/global-registrator";

import { until } from "./until.ts";

const NATIVE = [
  "fetch",
  "WebSocket",
  "Request",
  "Response",
  "Headers",
  "AbortController",
  "AbortSignal",
  // what a page sends by fetch is Bun's own too
  "Blob",
  "File",
] as const;
const Native = globalThis.WebSocket;
const nativeTimeout = globalThis.setTimeout;

/** The states each element has set (`:state(here)`): happy-dom has no ElementInternals, so they're kept here. */
export const states = new WeakMap<Element, Set<string>>();

/** Every socket a page has opened, newest last; the link its browser holds, sent as its cookie; and whether
 * there's no server to be had (`down`: a socket then goes where nothing answers). */
export const sockets: WebSocket[] = [];
export const browser = { link: "", down: false };

/** What a page asked by the browser's own confirm, alert or prompt, which aren't shown everywhere (a WebView, a
 * browser pane) and there answer nothing, unseen: as here. A page asks in a `<dialog>` of its own, and a page
 * left having asked one is refused (`leave`). */
export const asked: string[] = [];

// Register one Bun plugin to load HTTP ES modules (`/code/...`) in happy-dom tests with per-page cache isolation,
// mirroring a real browser's native `<script type="module">` + `<script type="importmap">` loader.
let pageGen = 0;
let pluginRegistered = false;
const imports = new Set<Promise<unknown>>();
function ensureModulePlugin() {
  if (pluginRegistered) return;
  pluginRegistered = true;
  Bun.plugin({
    name: "catboat-http-modules",
    setup(build) {
      build.onResolve({ filter: /^catboat-mod:/ }, (args) => ({
        path: args.path.slice("catboat-mod:".length),
        namespace: "catboat-mod",
      }));
      // what a page imports by its address (blank's page, catboat's modules from `/_catboat/`): from the server, for
      // this page alone, as a browser loads it
      build.onResolve({ filter: /^https?:\/\// }, (args) => ({
        path: `${pageGen}|${args.path}`,
        namespace: "catboat-mod",
      }));
      // what a page's module imports, by a path beside it, or by `catboat/<name>`, which the page's import map sends
      // to `/_catboat/<name>.js`: from the server, as the page loads it, so a page holds one of each
      build.onResolve({ filter: /^(\.\.?\/|catboat\/)/ }, (args) => {
        if (!args.importer.startsWith("catboat-mod:")) return undefined;
        const rest = args.importer.slice("catboat-mod:".length);
        const sep = rest.indexOf("|");
        const gen = rest.slice(0, sep);
        const base = rest.slice(sep + 1);
        const to = args.path.startsWith("catboat/") ? `/_catboat/${args.path.slice("catboat/".length)}.js` : args.path;
        return { path: `${gen}|${new URL(to, base).href}`, namespace: "catboat-mod" };
      });
      build.onLoad({ filter: /.*/, namespace: "catboat-mod" }, async (args) => {
        const sep = args.path.indexOf("|");
        const target = args.path.slice(sep + 1);
        const res = await fetch(target, { headers: browser.link ? { cookie: `link=${browser.link}` } : {} });
        // a server of a test's own that serves no `/_catboat/`: the module is the test's, as its page's are
        const library = /\/_catboat\/([\w-]+)\.js$/.exec(target)?.[1];
        if (res.status === 404 && library)
          return {
            contents: `export * from ${JSON.stringify(Bun.resolveSync(`catboat/${library}`, import.meta.dir))};`,
          };
        if (!res.ok) throw new Error(`HTTP ${res.status} loading ${target}`);
        return { contents: await res.text(), loader: "js" };
      });
    },
  });
}

export function enter(url: string) {
  ensureModulePlugin();
  const gen = ++pageGen;
  (globalThis as { __catboatImport?: (u: string) => Promise<unknown> }).__catboatImport = (u: string) => {
    if (gen !== pageGen) return Promise.resolve();
    const p = import(`catboat-mod:${gen}|${u}`).finally(() => imports.delete(p));
    imports.add(p);
    return p;
  };
  const kept = NATIVE.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)!] as const);
  // a frame is a page of its own (a change is tried in one): loaded, as a browser would, from what it holds
  GlobalRegistrator.register({
    url,
    settings: { enableIframePageLoading: true, handleDisabledFileLoadingAsSuccess: true },
  });
  for (const [name, was] of kept) Object.defineProperty(globalThis, name, was);
  // a window that closes forgets what it was to do next. The test's server is in this process too, and what it sets for its
  // next turn as a page is open is still to be done once the page is left, or it waits for that for good: so what has no
  // wait is Bun's own to do, and `leave` lets what the page set of those be done first
  const paged = globalThis.setTimeout;
  globalThis.setTimeout = ((then: () => void, wait?: number, ...of: []) =>
    (wait ? paged : nativeTimeout)(then, wait, ...of)) as typeof setTimeout;
  asked.length = 0;
  for (const name of ["confirm", "alert", "prompt"])
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: () => void asked.push(name) });

  // a browser sends its cookie with a socket; Bun's WebSocket is told to
  globalThis.WebSocket = class extends Native {
    constructor(to: string | URL) {
      const headers = { cookie: `link=${browser.link}`, origin: new URL(url).origin };
      // @ts-expect-error Bun’s WebSocket takes headers; the page’s type doesn’t say so
      super(browser.down ? "ws://localhost:1/" : to, { headers });
      sockets.push(this);
    }
  };

  // a browser sends its cookie, and where it's from, when a page asks its own site for something; Bun's
  // fetch is told to. (A page asks by a whole address, a URL; a test, which says its own headers, by words.)
  const ask = globalThis.fetch;
  globalThis.fetch = ((to: string | URL | Request, init?: RequestInit) =>
    to instanceof URL
      ? ask(to, { ...init, headers: { cookie: `link=${browser.link}`, origin: new URL(url).origin } })
      : ask(to, init)) as typeof fetch;

  Object.defineProperty(HTMLElement.prototype, "attachInternals", {
    configurable: true,
    value(this: HTMLElement) {
      states.set(this, new Set());
      return { states: states.get(this) };
    },
  });

  // happy-dom upgrades pre-existing custom elements without calling attributeChangedCallback for observed attributes
  const define = customElements.define.bind(customElements);
  // and it keeps the elements waiting to be upgraded newest first, so it upgrades them in reverse: a browser upgrades
  // them in the page's order (where an order of styles and scripts is the page's)
  const waiting = Object.getOwnPropertySymbols(customElements).find((s) => s.description === "callbacks");
  customElements.define = (name, kind, options) => {
    (customElements as unknown as Record<symbol, Map<string, unknown[]>>)[waiting!]?.get(name)?.reverse();
    define(name, kind, options);
    const observed = (kind as unknown as { observedAttributes?: string[] }).observedAttributes ?? [];
    for (const el of document.querySelectorAll(name))
      for (const attr of observed) {
        const value = el.getAttribute(attr);
        if (value != null)
          (
            el as HTMLElement & { attributeChangedCallback?: (...a: (string | null)[]) => void }
          ).attributeChangedCallback?.(attr, null, value);
      }
  };

  // a browser refuses an element made by `createElement` that has children or attributes as its constructor ends: it
  // reports a NotSupportedError, and makes one that does nothing. happy-dom makes it all the
  // same, so it is thrown here, where a test sees it
  const create = document.createElement.bind(document);
  const registry = customElements;
  document.createElement = (name: string, options?: ElementCreationOptions) => {
    const el = create(name, options);
    if (registry.get(name) && (el.childNodes.length || el.attributes.length))
      throw new DOMException(`<${name}> has children or attributes as it is made`, "NotSupportedError");
    return el;
  };
}

export async function leave() {
  pageGen++;
  const its = sockets.splice(0);
  for (const ws of its) ws.close();
  // Wait for any in-flight HTTP module import from `src/building/page/code.ts` while happy-dom globals still exist;
  // subsequent queued imports see the incremented `pageGen` and resolve as no-ops before teardown.
  while (imports.size) await Promise.allSettled([...imports]);
  // what the sockets closing sets going on the page ends while there is still a page: one that closed after it was gone
  // would try again a second later (`dial`), in the next test, and find no `location`
  await until(() => its.every((ws) => ws.readyState === Native.CLOSED), "the page's sockets, closed");
  await Bun.sleep(10);
  // happy-dom tells each element left in a page it closes that it is disconnected, while it says it is connected: taken
  // out first, each is told as a browser tells it
  document.body.replaceChildren();
  await GlobalRegistrator.unregister();
  delete (globalThis as { __catboatImport?: unknown }).__catboatImport;
  globalThis.WebSocket = Native;
  if (asked.length) throw new Error(`the page asked by ${asked.join(", ")}: it asks in a <dialog> of its own`);
}

/** The page loaded again, as a browser does it: a window of its own, its body as the server gives it, and its script
 * (`entry`) run anew, bundled, so nothing that ran on the page before is kept. An open page is loaded again where
 * what ran can't be taken back; a test's modules are run once, so the page's are bundled here. */
export async function loaded(url: string, entry: string) {
  // a module, as a browser runs one: it may wait at its top (for what it loads), and imports nothing by name
  const built = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm" });
  const script = await built.outputs[0]!.text();
  await leave();
  enter(url);
  const html = await (await fetch(url, { headers: { cookie: `link=${browser.link}` } })).text();
  document.body.innerHTML = html.slice(html.indexOf(">", html.indexOf("<body")) + 1, html.indexOf("</body>"));
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- run freshly bundled page script in happy-dom
  await (new Function(`return (async () => {\n${script}\n})();`) as () => Promise<void>)();
}

export { until };

/** What a page is told, a thing at a time: a doc it opens is told whole, in one (`things`), spread out here, each
 * with the trial and doc it was told for. */
export const spread = (m: Record<string, any>): Record<string, any>[] =>
  m.things ? m.things.map((t: object) => ({ try: m.try, doc: m.doc, ...t })) : [m];

/** A thing draws once its attributes have changed, all together, a moment after: wait for that moment. */
export const drawn = () => new Promise<void>((done) => queueMicrotask(done));

/** A part of a thing's display, by name. */
export const part = <T extends HTMLElement = HTMLElement>(thing: Element | null | undefined, name: string) =>
  thing!.shadowRoot!.querySelector(`[part~="${name}"]`) as T;

/** Whether a form qualifies for native HTML implicit submission on Enter (HTML §4.10.21.2): either it has an enabled
 * submit button, or at most one text-like input control. */
const canImplicitSubmit = (form: HTMLFormElement) => {
  const inputs = [...form.querySelectorAll("input, button")];
  if (
    inputs.some(
      (el) =>
        !(el as HTMLButtonElement).disabled &&
        ((el.tagName === "BUTTON" && (!el.getAttribute("type") || el.getAttribute("type") === "submit")) ||
          (el.tagName === "INPUT" && (el.getAttribute("type") === "submit" || el.getAttribute("type") === "image"))),
    )
  )
    return true;
  const textInputs = form.querySelectorAll(
    'input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="tel"], input[type="email"], input[type="password"], input[type="date"], input[type="month"], input[type="week"], input[type="time"], input[type="datetime-local"], input[type="number"]',
  );
  return textInputs.length <= 1;
};

/** Approve the assembly waiting, as a person does: once the page offers it, a moment after the server has tried it. */
export async function approve() {
  const button = () => part<HTMLButtonElement>(document.querySelector("#assemblies > an-assembly"), "approve");
  await until(() => document.querySelector("#assemblies > an-assembly") && !button().disabled, "Approve, offered");
  button().click();
}

/** Type into a field and press a key (`composing`: while a word is still being composed, as an IME does). When
 * pressing Enter (not composing) inside a `<form>` that qualifies for native implicit submission, emulates browser
 * implicit form submission (respecting `required` / constraint validation). */
export function type(field: HTMLInputElement, words: string, key = "Enter", composing = false) {
  field.value = words;
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing: composing });
  field.dispatchEvent(e);
  if (
    key === "Enter" &&
    !composing &&
    !e.defaultPrevented &&
    field.form &&
    canImplicitSubmit(field.form) &&
    field.form.checkValidity()
  )
    field.form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}
