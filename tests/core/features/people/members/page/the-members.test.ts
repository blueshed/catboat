// `catboat/the-members` and `catboat/a-member`, in happy-dom, with no server: who's in, as one element a
// page places with no script, its three looks, where it invites; and a member's row.
import { afterAll, beforeAll, expect, mock, spyOn, test } from "bun:test";

import { drawn, enter, leave, part, type, until } from "../../../../../dom.ts";

type Doc = HTMLElement & { write: (kind: string, key: null, fields: object) => Promise<string> };
const asked: unknown[] = [];

beforeAll(async () => {
  enter("http://localhost/");
  await import("catboat/the-members");
  addEventListener("write", (e) => asked.push((e as CustomEvent).detail));
});
afterAll(leave);

/** A members' doc filled as the server would: Sam (me), Root, and a link for an agent. */
const fill = (doc: Element) => {
  doc.innerHTML =
    `<a-member key="1" data-name="Root" data-colour="1" data-by=""></a-member>` +
    `<a-member key="2" data-name="sam" data-colour="2" data-me="1" data-path="/in/s"></a-member>` +
    `<a-link key="3" data-name="claude" data-colour="2" data-path="/mcp/x"></a-link>`;
};

test("as an avatar: my initial in my colour, that opens the panel; it holds the page's document if it gave one", async () => {
  document.body.innerHTML = `<the-members><catboat-doc id="given" doc="members"></catboat-doc></the-members>`;
  const them = document.querySelector("the-members")!;
  const doc = document.getElementById("given")!;
  expect(them.querySelectorAll("catboat-doc").length).toBe(1);
  // before anyone is told, the person's icon
  expect(part(them, "avatar").querySelector("svg")).not.toBeNull();
  fill(doc);
  await until(() => part(them, "avatar").textContent === "S", "my initial");
  expect(part(them, "trigger").getAttribute("part")).toBe("trigger");
  expect(part(them, "avatar").outerHTML).toContain("--hue: var(--m2)");
  // renamed, it says so
  doc.querySelector(`[data-me="1"]`)!.setAttribute("data-name", "Ann");
  await until(() => part(them, "avatar").textContent === "A", "the new initial");

  const panel = part(them, "panel");
  expect(panel.getAttribute("popover")).toBe("auto");
  // the panel's own button, so the browser opens it, and closes it on a second click
  expect(part<HTMLButtonElement>(them, "trigger").popoverTargetElement).toBe(panel);
});

test("where it invites: Return writes who's named, into who's in", async () => {
  const them = document.querySelector("the-members")!;
  const doc = them.querySelector("catboat-doc") as Doc;
  const write = mock(async () => "");
  doc.write = write;
  const invite = part<HTMLInputElement>(them, "invite");
  type(invite, "  ", "Enter");
  type(invite, "Jo", "Enter", true);
  type(invite, "Jo", "Tab");
  expect(write).not.toHaveBeenCalled();
  type(invite, " Jo ");
  type(part<HTMLInputElement>(them, "agent-link"), "quill");
  expect(write.mock.calls as unknown[]).toEqual([
    ["a-member", null, { name: "Jo" }],
    ["a-link", null, { name: "quill" }],
  ]);
  await Bun.sleep(0);
  expect(invite.value).toBe("");
  // refused, what was typed stays, to be put right; what is typed since stays too
  doc.write = mock(async () => "somebody has that name");
  type(invite, "Jo");
  await Bun.sleep(0);
  expect(invite.value).toBe("Jo");
  let done!: (no: string) => void;
  doc.write = mock(() => new Promise<string>((r) => (done = r)));
  type(invite, "Jo");
  invite.value = "Jon";
  done("");
  await Bun.sleep(0);
  expect(invite.value).toBe("Jon");
  // form submission respects native `required` and works via form submit / requestSubmit
  const form = invite.form!;
  expect(invite.required).toBe(true);
  invite.value = "";
  expect(form.checkValidity()).toBe(false);
  const submitWrite = mock(async () => "");
  doc.write = submitWrite;
  invite.value = "Ada";
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  expect(submitWrite.mock.calls as unknown[]).toEqual([["a-member", null, { name: "Ada" }]]);
});

test("as a strip: everyone's initial, mine first; an invite may be an agent's, and no agent's link is made here", async () => {
  document.body.innerHTML = `<the-members as="strip" agent-invite no-agents></the-members>`;
  const them = document.querySelector("the-members")!;
  // it gave none: it makes its own
  await until(() => them.querySelector(`catboat-doc[doc="members"]`), "its own document");
  const doc = them.querySelector(`catboat-doc[doc="members"]`) as Doc;
  fill(doc);
  await until(() => part(them, "trigger").textContent === "SR", "everyone");
  expect(part(them, "trigger").getAttribute("part")).toBe("trigger strip");
  expect([...part(them, "trigger").children].map((c) => c.getAttribute("part"))).toEqual(["avatar", "avatar more"]);
  // online presence marks the member's chip as `present`
  doc.querySelector(`[key="1"]`)!.setAttribute("data-present", "1");
  await until(() => part(them, "trigger").children[1]?.getAttribute("part") === "avatar more present", "online chip");
  expect(part(doc.querySelector(`[key="1"]`), "present").getAttribute("aria-label")).toBe("Present");

  const write = mock(async () => "");
  doc.write = write;
  part<HTMLInputElement>(them, "agent").checked = true;
  type(part<HTMLInputElement>(them, "invite"), "quill");
  type(part<HTMLInputElement>(them, "invite"), "Jo");
  expect(write.mock.calls as unknown[]).toEqual([
    ["a-member", null, { name: "quill", agent: 1 }],
    ["a-member", null, { name: "Jo" }],
  ]);
});

test("the page's own links head the panel, the page's still; one taken closes it", () => {
  const them = document.querySelector("the-members")!;
  const mine = Object.assign(document.createElement("a"), { slot: "mine", href: "#/me", textContent: "My page" });
  them.append(mine);
  const panel = part(them, "panel");
  // where the page's own go: first in the panel, before who's in
  expect(panel.firstElementChild!.getAttribute("name")).toBe("mine");
  expect((panel.firstElementChild as HTMLSlotElement).assignedElements()).toEqual([mine]);
  // happy-dom has no popover: the panel is closed as the browser would be asked to
  const hide = mock(() => {});
  panel.hidePopover = hide;
  mine.click();
  expect(hide).toHaveBeenCalledTimes(1);
  // what isn't the page's own (who's in, where to invite) leaves it open
  part(them, "invite").click();
  expect(hide).toHaveBeenCalledTimes(1);
});

test("as a list: the panel is in the page, with no way in; taken away, it watches no more", () => {
  const them = document.querySelector("the-members")!;
  them.setAttribute("as", "list");
  expect(part(them, "panel").hasAttribute("popover")).toBe(false);
  // in the page, there is no panel to close: a link of its own taken leaves it be
  const hide = mock(() => {});
  part(them, "panel").hidePopover = hide;
  them.querySelector<HTMLAnchorElement>(`[slot="mine"]`)!.click();
  expect(hide).not.toHaveBeenCalled();
  them.remove();
  // nobody, nothing shown but the icon
  document.body.innerHTML = `<the-members as="strip"></the-members>`;
  expect(part(document.querySelector("the-members"), "trigger").querySelector("svg")).not.toBeNull();
});

test("a member's row: their name copies their link; its QR code shows it; ✎ renames me; ↻ replaces; × asks first", async () => {
  document.body.innerHTML = `<the-members as="list"><catboat-doc doc="members"></catboat-doc></the-members>`;
  fill(document.querySelector("catboat-doc")!);
  const [root, me] = [...document.querySelectorAll("a-member")];
  await drawn();
  expect([part<HTMLButtonElement>(root, "words").disabled, part<HTMLButtonElement>(me, "words").disabled]).toEqual([
    true,
    false,
  ]);
  // a person each, and no roles where the app says none
  expect([part(root, "kind").getAttribute("aria-label"), part(root, "role").hidden]).toEqual(["Person", true]);
  const clipboard = spyOn(navigator.clipboard, "writeText").mockImplementation(async () => {});
  part(me, "words").click();
  await until(() => clipboard.mock.calls.length, "copied");
  clipboard.mockRestore();

  // their link as a QR code, for a phone to scan, in a dialog of the row's own
  const { qr } = await import("catboat/qr");
  part(me, "qr").click();
  const shown = part<HTMLDialogElement>(me, "qr-dialog");
  expect([shown.open, part(me, "qr-title").textContent]).toEqual([true, "Scan to sign in as sam"]);
  const code = part(me, "qr-code").querySelector("svg")!;
  expect(code.getAttribute("aria-label")).toBe("QR code of sam’s link");
  expect(qr("http://localhost/in/s")).toContain(`d="${code.querySelector("path")!.getAttribute("d")}"`);
  shown.close();

  const field = part<HTMLInputElement>(me, "name");
  part(me, "rename").click();
  expect([field.hidden, part(me, "words").hidden, field.value]).toEqual([false, true, "sam"]);
  field.value = "Sam";
  field.dispatchEvent(new Event("change"));
  field.dispatchEvent(new Event("blur"));
  expect(field.hidden).toBe(true);
  part(me, "replace").click();
  part(root, "drop").click();
  expect(part(root, "asks").textContent).toBe(
    "Remove Root? Their link will open nothing, and those they invited pass to whoever invited them.",
  );
  part(root, "sure").click();
  expect(asked.splice(0)).toEqual([{ name: "Sam" }, { replace: 1 }, null]);

  // my own link replaced by me: this browser goes in by the new one
  const assign = spyOn(location, "assign").mockImplementation(() => {});
  me!.setAttribute("data-path", "/in/new");
  await drawn();
  expect(assign.mock.calls).toEqual([["/in/new"]]);
  assign.mockRestore();
});

test("an agent invited is drawn as one, apart from a person, and its name copies its door's link", async () => {
  await import("catboat/said");
  document.body.innerHTML = `<the-members as="list" agent-invite><catboat-doc doc="members"></catboat-doc></the-members>`;
  const them = document.querySelector("the-members")!;
  const doc = them.querySelector("catboat-doc") as Doc;
  fill(doc);
  // the server's answer, as it gives it: the member it made, an agent, whose link is the door's
  const write = mock(async (_kind: string, _key: null, fields: object) => {
    const { name, agent } = fields as { name: string; agent: number };
    doc.insertAdjacentHTML(
      "beforeend",
      `<a-member key="4" data-name="${name}" data-colour="3" data-agent="${agent}" data-path="/mcp/0123"></a-member>`,
    );
    return "";
  });
  doc.write = write;
  part<HTMLInputElement>(them, "agent").checked = true;
  type(part<HTMLInputElement>(them, "invite"), "Claude");
  expect(write.mock.calls as unknown[]).toEqual([["a-member", null, { name: "Claude", agent: 1 }]]);
  const claude = doc.querySelector(`a-member[key="4"]`)!;
  expect([claude.getAttribute("data-agent"), claude.getAttribute("data-path")!.slice(0, 5)]).toEqual(["1", "/mcp/"]);
  await drawn();
  // each row begins with what they are, said and drawn: a person, or an agent
  const sam = doc.querySelector(`a-member[data-me="1"]`)!;
  expect([sam, claude].map((m) => part(m, "kind").getAttribute("aria-label"))).toEqual(["Person", "Agent"]);
  expect(part(claude, "kind").innerHTML).not.toBe(part(sam, "kind").innerHTML);
  expect(part(claude, "kind").innerHTML).toContain("<rect");
  // its name copies its whole link, for the person to give it, and the page says so
  const copied: string[] = [];
  const clipboard = spyOn(navigator.clipboard, "writeText").mockImplementation(async (text) => void copied.push(text));
  part(claude, "words").click();
  await until(() => document.getElementById("said")?.textContent === "Claude’s link is copied", "the notice");
  expect(copied).toEqual([`${location.origin}/mcp/0123`]);
  clipboard.mockRestore();
});

test("what an app says of its members' rows, on their doc: the question before one is removed, and their roles", async () => {
  document.body.innerHTML =
    `<catboat-doc doc="members" data-asks="Remove {name}? Their lists pass on." data-roles="front kitchen">` +
    `<a-member key="1" data-name="Ana" data-front="1" data-kitchen="1" data-path="/in/a"></a-member>` +
    `<a-member key="2" data-name="quill" data-agent="1" data-front="0"></a-member></catboat-doc>`;
  const [ana, quill] = [...document.querySelectorAll("a-member")];
  await drawn();
  expect([part(ana, "role").textContent, part(ana, "role").hidden]).toEqual(["front, kitchen", false]);
  expect([part(quill, "role").textContent, part(quill, "role").hidden]).toEqual(["", true]);
  // a role changed alone, live, is drawn
  ana!.setAttribute("data-kitchen", "0");
  quill!.setAttribute("data-front", "1");
  await drawn();
  expect([part(ana, "role").textContent, part(quill, "role").textContent]).toEqual(["front", "front"]);
  // an agent is drawn as one
  expect([ana, quill].map((m) => part(m, "kind").getAttribute("aria-label"))).toEqual(["Person", "Agent"]);
  part(quill, "drop").click();
  expect(part(quill, "asks").textContent).toBe("Remove quill? Their lists pass on.");
  part<HTMLDialogElement>(quill, "ask").close("");
  expect(asked).toEqual([]);
});
