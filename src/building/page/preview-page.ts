// The page Preview draws an assembly in (`catboat/an-assembly`): in an opaque-origin
// `<iframe sandbox="allow-scripts allow-forms">` with a strict Content Security Policy. Its scripts and library modules come
// only from this server's `/_catboat/` and `/code/` routes, by an import map said by its hash; a worker starts only from a
// Blob of the frame's own making; stylesheets load by `<link>`; images and media only from `/file/` or `data:`; and requests
// and forms go nowhere. It is held by a document of catboat's own that lets it be sent nowhere (`confined`). What a frame can
// still reach is in docs/deferred.md, P.
import { RUNS } from "../../features/compute/page/card/chart-sandbox.ts";
import { sha256Base64 } from "../../runtime/page/shell/sha256.ts";
import { PUBLIC_MODULES } from "../browser/public-modules.ts";

const escapeAttr = (s: string) => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/** This page's stylesheets, as links by their whole addresses, for the preview frame to load as it does. */
const stylesheetLinks = () =>
  [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]')]
    .map((el) => new URL(el.getAttribute("href")!, location.href).href)
    .map((href) => `<link rel="stylesheet" href="${escapeAttr(href)}">`)
    .join("");

/** The preview frame's import map (whole addresses, as `srcdoc` has an opaque origin), and its hash, so `script-src`
 * needs neither `'unsafe-inline'` nor `'unsafe-eval'`. */
function importMapFor(origin: string) {
  const json = JSON.stringify({
    imports: Object.fromEntries(PUBLIC_MODULES.map((m) => [`catboat/${m}`, `${origin}/_catboat/${m}.js`])),
  });
  return { json, hash: sha256Base64(json) };
}

/** The document around the previewed page. Where a frame may be sent is said by the policy of the page holding it,
 * never by its own: so the previewed page is held by this one, whose `frame-src 'none'` stops a draft carrying what it
 * reads out in an address (`location = "https://…?" + words`, a link, a refresh). It isn't the app's page that says so,
 * because an app may hold other sites' frames. It passes messages between the page and Preview. When a draft tries to go
 * to another address, which the policy says, or leaves its page, which the page says (`left`, `src/building/page/frame.ts`), it goes
 * too, and Preview hears that as its frame's second `load`. The held frame's own `load` doesn't say it: WebKit fires
 * one for a move within the page as well. */
const confined = (page: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="color-scheme" content="light dark">` +
  `<meta http-equiv="Content-Security-Policy" content="frame-src 'none'">` +
  `<style>html, body, iframe { display: block; block-size: 100%; inline-size: 100%; margin: 0; border: 0 }</style><script>` +
  `const go = () => location.replace("about:blank");` +
  `addEventListener("securitypolicyviolation", go);` +
  `addEventListener("message", ({ source, data }) => {` +
  `if (source === parent) frames[0]?.postMessage(data, "*");` +
  `else if (data?.left) go();` +
  `else if (source === frames[0]) parent.postMessage(data, "*"); });` +
  `</script></head><body><iframe sandbox="allow-scripts allow-forms" title="The page, with this assembly" ` +
  `srcdoc="${escapeAttr(page)}"></iframe></body></html>`;

/** The document for Preview's frame: the page at the path `at`, whose messages have the mark `draw`. */
export function previewPage(at: string, draw: string) {
  const origin = location.origin;
  const { json, hash } = importMapFor(origin);
  const csp = [
    `default-src 'none'`,
    // and a code cell's runner (`series`): its frame, written in, takes this policy as well as its own
    `script-src ${origin}/_catboat/ ${origin}/code/ 'sha256-${hash}' '${RUNS}'`,
    // a web component's worker: the frame's origin is its own, so one is started from a Blob alone
    `worker-src blob:`,
    `style-src ${origin} 'unsafe-inline'`,
    `img-src ${origin}/file/ data:`,
    `media-src ${origin}/file/ data:`,
    `connect-src 'none'`,
    `form-action 'none'`,
  ].join("; ");
  return confined(
    `<!doctype html><html lang="en" data-page="${encodeURI(at)}" data-origin="${escapeAttr(origin)}" data-draw="${draw}">` +
      `<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escapeAttr(csp)}">` +
      `${stylesheetLinks()}<script type="importmap">${json}</script></head><body>` +
      `<catboat-doc id="code" doc="code"></catboat-doc>` +
      `<header class="shell"><catboat-doc id="undo" doc="undo"></catboat-doc><the-members id="shell-members" as="avatar"><catboat-doc id="members" doc="members"></catboat-doc></the-members></header>` +
      `<script type="module" src="${escapeAttr(origin)}/_catboat/frame.js"></script></body></html>`,
  );
}
