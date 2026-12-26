// The page: nothing of its own but a way in. Its web components and styles are the code that is everyone's, kept
// in the store and drawn as they are told (`catboat/code`); the assemblies waiting wait behind a button at the
// top, to be tried and approved (`an-assembly`); who's in is an avatar beside it (`the-members`), until the app
// places its own; a refusal is said, and a notice (the last assembly approved), until the app says them its own way;
// until anything is approved, the way in for an agent; and at an address the app has no page for, links to those it
// has. The member's compute, their cells (`the-cells`), their credentials, for their fetch sources
// (`the-credentials`), and what the app needs of them (`the-needs`), open from the avatar's panel, each by its icon and
// name, its code loaded the first time it is opened; a credential the app needs is asked for in Credentials, filled in. A server without compute leaves them out of the page (`data-compute`).
import type * as Code from "catboat/code";
import type * as Said from "catboat/said";
import type { TheCredentials } from "catboat/the-credentials";
import type { CredentialAsked } from "catboat/the-needs";
import type * as Things from "catboat/thing";

/** One of catboat's modules, from `/_catboat/`, where the page's import map sends an app's code that imports it, so a
 * window holds one of each. (One named in an import here would be bundled into the page, a copy of its own.) */
const load = (name: string): Promise<unknown> => import(new URL(`/_catboat/${name}.js`, location.origin).href);

// what says a notice listens before the code that may say one runs: each is run as it comes
const said = (await load("said")) as typeof Said;
const [things, code] = (await Promise.all([
  load("thing"),
  load("code"),
  ...["doc", "an-assembly", "a-write", "the-members", "the-undo"].map(load),
])) as [typeof Things, typeof Code];
const { notice, say } = said;
const { CREDENTIAL, FORMULA, icon, NEEDS } = things;

const $ = (id: string) => document.getElementById(id)!;

/** A panel, its code loaded the first time it is asked for; one that can't be loaded says so. */
const panel = <T = HTMLElement & { show(): void }>(id: string, name: string) =>
  load(name).then(
    () => $(id) as T,
    (e: unknown) => {
      say(`It couldn’t be opened: ${e instanceof Error ? e.message : String(e)}`);
      return new Promise<T>(() => undefined);
    },
  );

for (const [button, id, name, drawn] of [
  ["compute-btn", "cells", "the-cells", FORMULA],
  ["credentials-btn", "credentials", "the-credentials", CREDENTIAL],
  ["needs-btn", "needs", "the-needs", NEEDS],
] as const) {
  const opens = document.getElementById(button);
  opens?.insertAdjacentHTML("afterbegin", icon(drawn, "icon"));
  opens?.addEventListener("click", () => void panel(id, name).then((p) => p.show()));
}
document
  .getElementById("needs")
  ?.addEventListener(
    "credential",
    (e) =>
      void panel<TheCredentials>("credentials", "the-credentials").then((c) =>
        c.give((e as CustomEvent<CredentialAsked>).detail),
      ),
  );

// the button says how many assemblies wait; with none, it isn't there
const count = () => {
  const n = $("assemblies").querySelectorAll(":scope > an-assembly").length;
  $("assemblies-btn").textContent = n === 1 ? "1 assembly" : `${n} assemblies`;
  $("assemblies-btn").hidden = n === 0;
  if (n === 0 && $("assemblies-panel").matches(":popover-open")) $("assemblies-panel").hidePopover();
};
$("assemblies").addEventListener("changed", count);
count();

// the trail button appears once there is a write to show (hidden for non-auditors and guests)
const trail = () => {
  $("trail-btn").hidden = $("trail").querySelector(":scope > a-write") === null;
};
$("trail").addEventListener("changed", trail);
trail();

// with nothing approved yet, whoever made a link for an agent is shown how to give it to Claude, which says what can
// be made here (`catboat/assemblies`' words)
const start = () => {
  const path = document.querySelector("#members > a-link:not([data-ended])")?.getAttribute("data-path");
  const made = document.querySelector(
    '#code > :is(a-component, a-style, a-word, a-table:not([key="member"]), a-view:not([key="approvers"]), a-trigger, a-function, a-plan:not([data-version="0"]))',
  );
  $("start-add").textContent = path ? `claude mcp add --transport http blank ${location.origin}${path}` : "";
  $("start").hidden = !path || made !== null;
};
for (const doc of ["code", "members"]) $(doc).addEventListener("changed", start);
start();

// where the app has no page, whoever opens this one is shown those it has
const pages = () => {
  const at = code.pagesIn(
    [...document.querySelectorAll("#code > a-component")].map((made) => made.getAttribute("key") ?? ""),
  );
  $("start-pages").hidden = at.length === 0 || at.includes(location.pathname);
  $("start-pages-links").replaceChildren(
    ...at.map((href) => Object.assign(document.createElement("a"), { href, textContent: href })),
  );
};
$("code").addEventListener("changed", pages);
pages();
$("start-copy").addEventListener("click", () => {
  void (navigator.clipboard?.writeText($("start-add").textContent) ?? Promise.reject(new Error("no clipboard"))).then(
    () => notice("Copied: paste it where you run Claude"),
    () => say("It couldn’t be copied here: select it, and copy it"),
  );
});
