// `<the-members>`: who is in the app, and where to invite somebody. A page needs no script to have it (`docs/guide.md`, the trust
// network). It is a button with my initial that opens a panel, a strip of everybody's initials that does the same, or the list
// itself with no button.
//
// The members' doc is a `<catboat-doc>` in the element, filled as any other is, and styled by the page's stylesheet. What the page puts
// in the element with `slot="mine"`, such as a link to its settings, is at the top of the panel, and a click on it closes the panel.
//
//   <the-members as="avatar|strip|list" no-agents agent-invite>
//     <a slot="mine" href="#/me">My page</a>
//   </the-members>
import "../../../../runtime/page/catboat-doc.ts";
import "./a-member.ts";
import "./a-link.ts";
import type { CatboatDoc } from "../../../../runtime/page/catboat-doc.ts";
import { adds, define, icon, PERSON } from "../../../../runtime/page/thing.ts";

/** A member's initial in their colour, or the icon of a person if they have no name yet. */
function avatar(member: Element | undefined, isMore: boolean) {
  const span = document.createElement("span");
  span.title = member?.getAttribute("data-name") ?? "";
  const isPresent = member?.getAttribute("data-present") === "1";
  span.setAttribute("part", ["avatar", isMore && "more", isPresent && "present"].filter(Boolean).join(" "));
  const colour = member?.getAttribute("data-colour");
  if (colour) span.style.setProperty("--hue", `var(--m${colour})`);
  const [initial] = span.title.trim();
  if (initial) span.textContent = initial.toUpperCase();
  else span.innerHTML = icon(PERSON, "icon");
  return span;
}

export class TheMembers extends HTMLElement {
  static observedAttributes = ["as"];
  readonly #root = this.attachShadow({ mode: "open" });
  readonly #watch = new MutationObserver(() => this.#draw());
  get #members() {
    return this.querySelector<CatboatDoc>(`:scope > catboat-doc`);
  }

  constructor() {
    super();
    this.#root.innerHTML =
      `<button part="trigger" aria-label="Who’s in" aria-haspopup="true"></button>` +
      `<div part="panel"><slot name="mine" part="mine"></slot><slot></slot>` +
      `<form part="invite-row"><input part="invite" name="name" placeholder="Invite" aria-label="Invite someone by name" required />` +
      `<label part="agent-as"><input part="agent" name="agent" type="checkbox" /> Agent</label></form>` +
      `<form part="agent-form"><input part="agent-link" name="name" placeholder="Link for an agent" aria-label="Name a link for an agent" required /></form></div>`;
    // The browser is told that the button is the panel's, so that a second click closes it. Were the panel opened by a script, that
    // click would first close it, as one outside it, and then open it again
    this.#part<HTMLButtonElement>("trigger").popoverTargetElement = this.#part("panel");
    adds(this.#part("invite-row"), ({ name, agent }) => {
      this.#part<HTMLInputElement>("agent").checked = false;
      return this.#members!.add("a-member", agent ? { name, agent: 1 } : { name });
    });
    adds(this.#part("agent-form"), ({ name }) => this.#members!.add("a-link", { name }));
    this.addEventListener("click", (e) => {
      const mine = (e.target as Element).closest(`[slot="mine"]`);
      if (mine?.parentElement === this && this.#as !== "list") this.#part("panel").hidePopover();
    });
  }
  connectedCallback() {
    this.#watch.observe(this, { childList: true, subtree: true, attributes: true });
    // The page may have put the members' doc in it, so that the server fills it. If not, one is made. A browser can call this before
    // what is in the element is there, so it looks a moment later
    queueMicrotask(() => {
      if (!this.#members) this.append(document.createElement("catboat-doc"));
      const doc = this.#members!;
      if (doc.getAttribute("doc") !== "members") doc.setAttribute("doc", "members");
    });
    this.attributeChangedCallback();
  }
  disconnectedCallback() {
    this.#watch.disconnect();
  }
  attributeChangedCallback() {
    const as = this.#as;
    const panel = this.#part("panel");
    if (as === "list") panel.removeAttribute("popover");
    else panel.setAttribute("popover", "auto");
    this.#part("trigger").setAttribute("part", as === "strip" ? "trigger strip" : "trigger");
    this.#draw();
  }

  get #as() {
    const as = this.getAttribute("as");
    return as === "strip" || as === "list" ? as : "avatar";
  }
  #part<T extends HTMLElement = HTMLElement>(name: string) {
    return this.#root.querySelector<T>(`[part~="${name}"]`)!;
  }

  /** Draw the button: my initial in my colour or, in a strip, everybody's, with mine first. */
  #draw() {
    const trigger = this.#part("trigger");
    const members = [...(this.#members?.querySelectorAll(":scope > a-member") ?? [])];
    const me = members.find((m) => m.getAttribute("data-me") === "1");
    const isStrip = this.#as === "strip" && members.length > 0;
    const shown = isStrip ? members.toSorted((a, b) => Number(b === me) - Number(a === me)) : [me];
    trigger.replaceChildren(...shown.map((member, i) => avatar(member, i > 0)));
  }
}
define("the-members", TheMembers);
