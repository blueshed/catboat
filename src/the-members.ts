// Who's in, as one element a page places with no script of its own (`docs/guide.md`, the trust network): as an
// avatar (the default), a strip of them, or a list. The members' doc stays in its light DOM, filled as any
// doc is, so page.css draws its rows as it does anywhere; the element adds a way in, and where to invite.
// What the page puts in it as `slot="mine"` (its own links: my page, my settings) heads the panel, the page's
// own still, for its stylesheet and script; a click on one closes the panel.
//
//   <the-members as="avatar|strip|list" no-agents agent-invite>
//     <a slot="mine" href="#/me">My page</a>
//   </the-members>
import "./catboat-doc.ts";
import "./a-member.ts";
import "./a-link.ts";
import type { CatboatDoc } from "./catboat-doc.ts";
import { define, icon, PERSON, sent } from "./thing.ts";

/** The first letter of a name, to stand for its member; none, the person icon. */
const initial = (name: string | null) => [...(name ?? "").trim()][0]?.toUpperCase() ?? "";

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
      `<div part="panel"><slot name="mine"></slot><slot></slot>` +
      `<form part="invite-row"><input part="invite" name="name" placeholder="Invite" aria-label="Invite someone by name" required />` +
      `<label part="agent-as"><input part="agent" type="checkbox" /> Agent</label></form>` +
      `<form part="agent-form"><input part="agent-link" name="name" placeholder="Link for an agent" aria-label="Name a link for an agent" required /></form></div>`;
    // the panel's own button, as the browser knows one: a click opens it and a second closes it (from script,
    // the press closes it as a click outside, and the click opens it again)
    (this.#part("trigger") as HTMLButtonElement).popoverTargetElement = this.#part("panel");
    this.#form("invite-row", "a-member", () => (this.#agent.checked ? { agent: 1 } : {}));
    this.#form("agent-form", "a-link");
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
      if (!this.#members) this.append(document.createElement("catboat-doc"));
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
  get #agent() {
    return this.#part<HTMLInputElement>("agent");
  }

  /** The way in: my initial in my colour; or, as a strip, everyone's, mine first. */
  #draw() {
    const trigger = this.#part("trigger");
    const members = [...(this.#members?.querySelectorAll(":scope > a-member") ?? [])];
    const me = members.find((m) => m.getAttribute("data-me") === "1");
    const chip = (m: Element | undefined, n: number) => {
      const span = Object.assign(this.ownerDocument.createElement("span"), {
        title: m?.getAttribute("data-name") ?? "",
      });
      const present = m?.getAttribute("data-present") === "1";
      span.setAttribute("part", [n ? "avatar more" : "avatar", present && "present"].filter(Boolean).join(" "));
      const colour = m?.getAttribute("data-colour");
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

  /** A form whose words, on submit, add a thing of that kind in who's in. */
  #form(part: string, kind: string, more: () => Record<string, unknown> = () => ({})) {
    const form = this.#part<HTMLFormElement>(part);
    const input = form.querySelector<HTMLInputElement>("input[name=name]")!;
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = String(new FormData(form).get("name") ?? "").trim();
      if (!name || !this.#members) return;
      const answer = this.#members.add(kind, { name, ...more() });
      this.#agent.checked = false;
      void sent(answer, input);
    });
  }
}
define("the-members", TheMembers);
