// Who's in, as one element a page places with no script of its own (`docs/guide.md`, the trust network): as an
// avatar (the default), a strip of them, or a list. The members' doc stays in its light DOM, filled as any
// doc is, so page.css draws its rows as it does anywhere; the element adds a way in, and where to invite.
// What the page puts in it as `slot="mine"` (its own links: my page, my settings) heads the panel, the page's
// own still, for its stylesheet and script; a click on one closes the panel.
//
//   <the-members as="avatar|strip|list" no-agents agent-invite>
//     <a slot="mine" href="#/me">My page</a>
//   </the-members>
import "./lightsail-doc.ts";
import "./a-member.ts";
import "./a-link.ts";
import type { LightsailDoc } from "./lightsail-doc.ts";
import { define, icon, PERSON, sent } from "./thing.ts";

/** The first letter of a name, to stand for its member; none, the person icon. */
const initial = (name: string | null) => [...(name ?? "").trim()][0]?.toUpperCase() ?? "";

export class TheMembers extends HTMLElement {
  static observedAttributes = ["as"];
  readonly #root = this.attachShadow({ mode: "open" });
  readonly #watch = new MutationObserver(() => this.#draw());
  get #members() {
    return this.querySelector<LightsailDoc>(`:scope > lightsail-doc`);
  }

  constructor() {
    super();
    this.#root.innerHTML =
      // what isn't offered here is gone, however the page lays the rest out
      `<style>[hidden] { display: none !important; }</style>` +
      `<button part="trigger" aria-label="Who’s in" aria-haspopup="true"></button>` +
      `<div part="panel"><slot name="mine"></slot><slot></slot>` +
      `<label part="invite-row"><input part="invite" placeholder="Invite" aria-label="Invite someone by name" />` +
      `<span part="agent-as"><input part="agent" type="checkbox" /> Agent</span></label>` +
      `<input part="agent-link" placeholder="Link for an agent" aria-label="Name a link for an agent" /></div>`;
    // the panel's own button, as the browser knows one: a click opens it and a second closes it (from script,
    // the press closes it as a click outside, and the click opens it again)
    (this.#part("trigger") as HTMLButtonElement).popoverTargetElement = this.#part("panel");
    this.#typed("invite", "a-member", () => (this.#agent.checked ? { agent: 1 } : {}));
    this.#typed("agent-link", "a-link");
    // the page's own link taken: where it goes is the page, and the panel is done with
    this.addEventListener("click", (e) => {
      const mine = (e.target as Element).closest(`[slot="mine"]`);
      if (mine?.parentElement === this && this.#as !== "list") this.#part("panel").hidePopover();
    });
  }
  connectedCallback() {
    // what it holds, and what is in that, as they come and change
    this.#watch.observe(this, { childList: true, subtree: true, attributes: true });
    // the doc it holds is the page's, if it gave one (so it is filled on first paint); else its own. A
    // browser may say the element is in the page before what is in it is, so it looks once that is said
    queueMicrotask(() => {
      if (!this.#members) this.append(document.createElement("lightsail-doc"));
      if (this.#members!.getAttribute("doc") !== "members") this.#members!.setAttribute("doc", "members");
    });
    this.attributeChangedCallback();
  }
  disconnectedCallback() {
    this.#watch.disconnect();
  }
  attributeChangedCallback() {
    // inline, as a list, it has no way in: it is the way in
    const as = this.#as;
    const panel = this.#part("panel");
    if (as === "list") panel.removeAttribute("popover");
    else panel.setAttribute("popover", "auto");
    this.#part("trigger").hidden = as === "list";
    this.#part("trigger").setAttribute("part", as === "strip" ? "trigger strip" : "trigger");
    this.#part("agent-as").hidden = !this.hasAttribute("agent-invite");
    this.#part("agent-link").hidden = this.hasAttribute("no-agents");
    this.#draw();
  }

  get #as() {
    const as = this.getAttribute("as");
    return as === "strip" || as === "list" ? as : "avatar";
  }
  #part<T extends HTMLElement = HTMLElement>(name: string) {
    return this.#root.querySelector<T>(`[part~="${name}"]`)!;
  }
  get #agent() {
    return this.#part<HTMLInputElement>("agent");
  }

  /** The way in: my initial in my colour; or, as a strip, everyone's, mine first. */
  #draw() {
    const trigger = this.#part("trigger");
    const members = [...(this.#members?.querySelectorAll(":scope > a-member") ?? [])];
    const me = members.find((m) => m.getAttribute("me") === "1");
    const chip = (m: Element | undefined, n: number) => {
      const span = Object.assign(this.ownerDocument.createElement("span"), { title: m?.getAttribute("name") ?? "" });
      span.setAttribute("part", n ? "avatar more" : "avatar");
      const colour = m?.getAttribute("colour");
      // in their colour: page.css's colours are the page's, and reach in by name
      if (colour) span.style.setProperty("--hue", `var(--m${colour})`);
      const letter = initial(span.title);
      if (letter) span.textContent = letter;
      else span.innerHTML = icon(PERSON, "icon");
      return span;
    };
    const shown = this.#as === "strip" ? [me, ...members.filter((m) => m !== me)].filter(Boolean) : [me];
    trigger.replaceChildren(...(shown.length ? shown : [undefined]).map(chip));
  }

  /** A field that writes what's typed into who's in, on Return (not while a word is composed), emptied once done. */
  #typed(part: string, kind: string, more: () => Record<string, unknown> = () => ({})) {
    const field = this.#part<HTMLInputElement>(part);
    field.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      const name = field.value.trim();
      if (!name || !this.#members) return;
      void sent(this.#members.write(kind, null, { name, ...more() }), field);
      this.#agent.checked = false;
      // what was said before is done with, once something is written
      this.dispatchEvent(new CustomEvent("wrote", { bubbles: true, composed: true }));
    });
  }
}
define("the-members", TheMembers);
