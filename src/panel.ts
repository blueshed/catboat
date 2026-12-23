// The look the library's panels share (`the-credentials`, `the-cells`, `the-cell`, `the-needs`): a panel over the page, and the dialogs
// it asks in, as the page asks a thing's question (page.css): a thin line, buttons to the right, what it does furthest
// right, in the blue, or in red where it can't be undone; a field drawn as the page's are; what went wrong in red.
// A panel is no taller than the window: its heading and words stay at its top, Add and Close in one row at its foot,
// and its list alone scrolls between them, however long it grows. And how each finds its parts, and opens a doc in it.
import "./catboat-doc.ts";
import type { CatboatDoc } from "./catboat-doc.ts";

/** A part of a panel, by its id, or `panel`, the panel itself. */
export const partOf = <T extends HTMLElement = HTMLElement>(root: ShadowRoot, id: string) =>
  root.querySelector<T>(id === "panel" ? `[part~="panel"]` : `#${id}`)!;

/** A doc opened in a panel, out of sight, telling `changed` each change from here on: whoever opens it has it by then, and
 * draws what it holds so far. */
export function openIn(root: ShadowRoot, name: string, changed: () => void) {
  const doc = Object.assign(document.createElement("catboat-doc") as CatboatDoc, { hidden: true });
  doc.setAttribute("doc", name);
  root.append(doc);
  doc.addEventListener("changed", changed);
  return doc;
}

const RED = "light-dark(#b3261e, #ff8a80)";
export const PANEL_CSS = `
/* what is hidden stays hidden, whatever display a rule gives it */
[hidden] { display: none !important; }
dialog {
  box-sizing: border-box;
  inline-size: min(24rem, calc(100% - 2rem));
  padding: 1rem 1.25rem;
  border: 1px solid var(--line);
  border-radius: 0.75rem;
  color: CanvasText;
  background: Canvas;
}
dialog[part~="panel"] {
  inline-size: min(36rem, calc(100% - 2rem));
  max-block-size: calc(100dvh - 2rem);
  overflow: hidden;
}
dialog[part~="panel"][open] {
  display: flex;
  flex-direction: column;
}
dialog::backdrop {
  background: rgb(0 0 0 / 0.35);
}
form, [part~="panel"] > div {
  display: grid;
  gap: 0.25rem;
}
[part~="panel"] > div {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-block-size: 0;
  gap: 1rem;
}
[part~="panel"] > div > * {
  flex: none;
}
[part~="panel"] > div > ul {
  flex: 0 1 auto;
  min-block-size: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}
h2 {
  margin: 0 0 0.5rem;
  font-size: 1.1rem;
  font-weight: 600;
}
p {
  margin: 0;
  text-wrap: pretty;
}
ul {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  margin: 0;
  padding: 0;
  list-style: none;
}
li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding-block: 0.5rem;
  border-block-end: 1px solid var(--line);
}
li:first-child {
  border-block-start: 1px solid var(--line);
}
li > span:first-child {
  overflow-wrap: anywhere;
}
li > span:last-child {
  display: flex;
  gap: 0.5rem;
  margin-inline-start: auto;
}
button {
  font: inherit;
  color: inherit;
  background: none;
  padding: 0.3rem 0.85rem;
  min-block-size: 44px;
  border: 1px solid var(--line);
  border-radius: 0.5rem;
  cursor: pointer;
}
.does {
  color: Canvas;
  background: var(--blue);
  border-color: transparent;
}
.sure {
  color: Canvas;
  background: ${RED};
  border-color: transparent;
}
/* Add at the foot's start, across from Close */
#add {
  margin-inline-end: auto;
}
textarea {
  font-family: ui-monospace, monospace;
  resize: vertical;
}
label.check {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-block-size: 44px;
}
label.check input {
  inline-size: auto;
  min-block-size: 0;
}
label {
  margin-block-start: 0.5rem;
  font-size: 0.9rem;
}
label small {
  opacity: 0.75;
}
/* a field in a label is the size of any other, and no iPhone zooms in on it */
input, select, textarea {
  font: inherit;
  font-size: 1rem;
  inline-size: 100%;
  box-sizing: border-box;
  padding: 0.45rem 0.65rem;
  min-block-size: 44px;
  border: 1px solid var(--line);
  border-radius: 0.5rem;
  background: none;
  color: inherit;
}
/* the select drawn as the fields are, not by the platform, with a chevron of its own */
select {
  appearance: none;
  padding-inline-end: 2rem;
  background-image: linear-gradient(45deg, transparent 50%, currentColor 50%),
    linear-gradient(135deg, currentColor 50%, transparent 50%);
  background-position: calc(100% - 1.15rem) 50%, calc(100% - 0.8rem) 50%;
  background-size: 0.35rem 0.35rem;
  background-repeat: no-repeat;
}
input:focus-visible, select:focus-visible, button:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: 1px;
}
.answers {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-block-start: 1rem;
}
[role="status"]:empty {
  display: none;
}
[role="status"] {
  overflow-wrap: anywhere;
}
#why, [data-fails="1"] {
  color: ${RED};
}
form [role="status"] {
  margin-block-start: 0.5rem;
}
`;
