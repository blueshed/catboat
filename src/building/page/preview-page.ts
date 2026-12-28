// The page that Preview draws an assembly in, as HTML for an `<iframe srcdoc>`. An assembly's code hasn't been approved, so the page
// can reach nothing outside itself:
//
//   its origin    is of its own (`sandbox`), so it has none of the app's cookies or storage
//   its scripts   come only from this server's `/_catboat/` and `/code/`, and a worker only from a Blob it makes
//   its images    and media come only from `/file/`, or are `data:`
//   its requests  and its forms go nowhere
//   its address   can't be changed: the page is held by a document that stops it (`confine`)
//
// What it can still reach is in `docs/deferred.md`, P.
import { RUNS } from "../../features/compute/page/card/chart-sandbox.ts";
import { sha256Base64 } from "../../runtime/page/shell/sha256.ts";
import { PUBLIC_MODULES } from "../browser/public-modules.ts";

const escapeAttribute = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/** Links to this page's stylesheets, by their whole addresses, as the frame has none of its own. */
const stylesheetLinks = () =>
  [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]')]
    .map((el) => new URL(el.getAttribute("href")!, location.href).href)
    .map((href) => `<link rel="stylesheet" href="${escapeAttribute(href)}">`)
    .join("");

/** The import map for `catboat/*`, and its hash, by which the policy lets in this one script written in the page. */
function importMapFor(origin: string) {
  const json = JSON.stringify({
    imports: Object.fromEntries(
      PUBLIC_MODULES.map((module) => [`catboat/${module}`, `${origin}/_catboat/${module}.js`]),
    ),
  });
  return { json, hash: sha256Base64(json) };
}

/** Put the previewed page inside a document of catboat's own, which stops it from going to another address. Without that, an
 * assembly could carry what it reads out in one (`location = "https://…?" + words`, a link, a refresh). A page's own policy can't
 * forbid this, but the policy of the page that holds it can: `frame-src 'none'`. The app's page can't be the one to say so,
 * as an app may hold frames of other sites.
 *
 * This document passes messages between the page and Preview. When the page tries to go elsewhere, it empties itself, and Preview
 * hears its frame load a second time. The two ways it knows are the policy's violation, and the page saying that it is
 * leaving (`left`, `frame.ts`). The inner frame's `load` won't do, as WebKit fires it for a move within the page too. */
const confine = (page: string) =>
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
  `srcdoc="${escapeAttribute(page)}"></iframe></body></html>`;

/** The HTML for Preview's frame: the page at a path of the app, whose messages have the mark `draw`. */
export function previewPage(path: string, draw: string) {
  const origin = location.origin;
  const { json, hash } = importMapFor(origin);
  const csp = [
    `default-src 'none'`,
    // `RUNS` is the script that runs a code cell, in a frame inside this one that takes this policy too
    `script-src ${origin}/_catboat/ ${origin}/code/ 'sha256-${hash}' '${RUNS}'`,
    `worker-src blob:`,
    `style-src ${origin} 'unsafe-inline'`,
    `img-src ${origin}/file/ data:`,
    `media-src ${origin}/file/ data:`,
    `connect-src 'none'`,
    `form-action 'none'`,
  ].join("; ");
  return confine(
    `<!doctype html><html lang="en" data-page="${encodeURI(path)}" data-origin="${escapeAttribute(origin)}" data-draw="${draw}">` +
      `<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escapeAttribute(csp)}">` +
      `${stylesheetLinks()}<script type="importmap">${json}</script></head><body>` +
      `<catboat-doc id="code" doc="code"></catboat-doc>` +
      `<header class="shell"><catboat-doc id="undo" doc="undo"></catboat-doc><the-members id="shell-members" as="avatar"><catboat-doc id="members" doc="members"></catboat-doc></the-members></header>` +
      `<script type="module" src="${escapeAttribute(origin)}/_catboat/frame.js"></script></body></html>`,
  );
}
