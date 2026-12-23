# Elements: a thing rendered

## Contents

- [A kind's element](#a-kinds-element)
- [From fields to element](#from-fields-to-element)
- [Fields written where they stand](#fields-written-where-they-stand)
- [Writing, and asking first](#writing-and-asking-first)
- [What the person may do](#what-the-person-may-do)
- [A canvas, a worker, and sound](#a-canvas-a-worker-and-sound)

The examples here are JavaScript, as an assembly's web components are.

In catboat's repository, shown working in `examples/northwind/components/`. The smallest is `a-category.ts`;
fields are `fields.ts`.

## A kind's element

Each kind is an element of its name, made from `Thing`. Its display is a shadow DOM of named parts (with
`[hidden] { display: none !important }` built in), and its fields arrive as `data-<field>` attributes. Name each kind
for what it means rather than how it looks (`a-need`, `a-song`, `a-happening`, not `a-point` or `a-box`), and keep
visual classes, colours and widths out of a thing's fields. Write a short comment beside the class saying what it means
and when to choose it; styling lives in the app's or assembly's stylesheet via `::part()` (`patterns`, `page`):

```js
import { define, template, Thing } from "catboat/thing";
import { money, to } from "./fields.js";

const display = template(`<a part="open"><span part="words"></span><span part="figure"></span></a>`);
export class ASum extends Thing {
  constructor() { super(display); }
  render() {
    this.$("open").href = to(`employee/${this.field("employee")}`);
    this.$("words").textContent = this.field("name") ?? "";
    this.$("figure").textContent = money(this.field("total"));
  }
}
define("a-sum", ASum);
```

- A `kind` must match `/^[a-z][a-z0-9]*(-[a-z0-9]+)+$/` (`a-list`, not `list`): non-matching top-level things are
  silently dropped; held ones become JSON text in `data-<field>`.
- Do not declare `observedAttributes`: one shared `MutationObserver` watches every connected `Thing` for any
  `data-*` attribute change automatically.
- `render()` updates from `data-*` attributes, once per microtask batch: a line told its qty and subtotal renders
  once. Override `render()`, not `attributeChangedCallback`.
- For transitions (which field, old and new value), override `changed(name, was, now)`, as `<a-member>` does.
- Off the page, it doesn't render (not in a doc). It renders on connect; any subclass `connectedCallback` calls
  `super.connectedCallback()` first, as `<a-member>` does.
- `this.$("words")` finds a part by name (`part="does drop"` matches `this.$("drop")`).
- `render()` is a no-op unless overridden.
- A row in a list is an `<a part="open">` to its own doc (`#/order/11074`). The router marks the open one.
- Draw an `<a>` to another doc only where the reader may go. Northwind's `link(a, doc)` leaves
  the words alone where `doc` is null.

## From fields to element

- Each of its fields is a lowercase `data-<field>` attribute, as text. Read text with `this.field("name")` (returns
  `string | null`), a truth as `this.yes("open")` (it says `1`: `"0"` is text, and true), and a number as
  `this.number("qty")` (`null` where it says nothing).
- Its identity stays on the `key` attribute (`this.getAttribute("key")`).
- A field that is null or absent has no `data-*` attribute: read `this.field(k) ?? …`. A change sets the
  attributes of the fields that changed; a doc told whole takes away any `data-*` attribute that isn't a field, so keep
  an element's own state in `:state()` or a part. No other attribute (`class`, `hidden`) is touched.
- A CSS `[data-*]` selector (like `an-item[data-priority="high"]::part(priority)`) only matches if the server emits
  that field or the component itself sets `this.dataset.*`; if a state rule never fires, check that the attribute is
  actually written on the host element.
- An object or a list that isn't things is JSON text: `JSON.parse(this.field("shippers") ?? "[]")`.
- A child thing (or growing list) is a child element, rendered by its own class, shown with `<slot>`.

## Fields written where they stand

- `this.fillIn(field, value)` shows a thing's field in an input, and leaves it alone while someone is typing in it.
  When they leave the input, it shows what the doc says.
- `this.setName(input, name)` writes words from an input where it stands. `this.counts(input, name)` writes a whole
  number. Return writes; Escape puts it back. What isn't one writes nothing. Both are
  `this.edits({ field, name, read, shown })`: what the input says is `read` (`undefined` writes nothing, `null`
  empties the field), and what the doc says is `shown` in it.
- `this.nameOf(input, mine, name)` shows a name, read-only unless `mine`.
- Northwind's `Fields` does this for a form of inputs: `field(key, label, as)` in the display, and
  `this.fill(mine)` in `render`, each input by `this.edits`. Money is typed in dollars and written in cents.
- Text entry uses a native HTML `<form>` with `required` inputs, a `submit` listener reading `FormData`, and
  `sent(doc.add("a-list", { name }), input)` to clear the input once the write succeeds.

## Writing, and asking first

- An element never writes a table. `this.write({ qty: 20 })` asks its doc to change some of its fields,
  `this.patch([{ op: "test", path: "/status", value: "open" }, { op: "replace", path: "/qty", value: 20 }])` sends RFC
  6902 ops with preconditions, and `this.write(null)` asks it to take it away. A nested child writes in place, by its own kind and key. It
  answers `""` once done, or why not, which is a `no` event on the element too: `if (await this.write(…))` puts
  back what it showed. `sent(write, field)` (`catboat/thing`) clears an input once done and keeps it on refusal.
- `drop(label, sure)` and `asks(question, sure)` (`catboat/thing`) are HTML, put in the display's template.
  `drop(label)` is a × (`part="does drop"`) that `Thing` wires itself: it writes `null` at once; with `asks(…)` in
  the display too, it asks first, in that `<dialog>`; with `sure` and no dialog, it is tapped twice.
- `this.ask(button, write, label)` asks before any write, in the display's `asks(…)` dialog: the question is
  `asks`' own, with `{name}` as `label` answers (by default the thing's `name` field). The-order's Ship is
  `this.ask(this.$("ship"), { shipped: 1 }, () => "order " + this.getAttribute("key"))`.
- Never use `confirm`, `alert` or `prompt`. In a WebView or the browser pane they answer no, unseen.
- `this.copy()` copies its `path` and says so (`said`), or says why it couldn't (`no`).
- `this.doc` is its doc's element. `this.doc.keep(file)` keeps a file and answers its name, and
  `this.doc.href(name)` is where to read it.
- `icon(PERSON, part, label)` and `icon(AGENT, …)` render person/agent icons. `CLIP` is a paperclip for files, `COPY` two sheets for copy buttons.
- `qr(text, label)` (`catboat/qr`) is a QR code of `text`, up to 271 bytes, as one inline `<svg>`: a page's link,
  to be scanned from the screen or printed.
- `<the-undo>` (`catboat/the-undo`) renders Undo/Redo for `<catboat-doc doc="undo">` (only while history exists) and
  binds Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z, and Ctrl+Y outside text inputs.

## What the person may do

The trigger decides, the fields say it, and the stylesheet shows it. An element knows of its reader only what its
doc says to them: a field such as `mine` or `open`, said in the view for each who. Hide what the fields say can't be
by the element's attribute, in the stylesheet:

```css
an-order-line:not([data-open="1"])::part(drop) { display: none; }
```

`part.hidden = true` works even when a stylesheet sets `display`. Grey a field in the element, `input.readOnly = !this.yes("open")`.
A refusal is for what slips past, never for what the page offered.

## A canvas, a worker, and sound

An element may draw on a `<canvas>` in its display, with WebGL2 (`getContext("webgl2")`), and may do its work off
the page in a worker. Both run on the page and in Preview alike, written this one way:

```js
import { define, template, Thing } from "catboat/thing";

/** What the worker runs: it imports nothing, and is sent what it needs. */
const work = () => {
  onmessage = ({ data: canvas }) => {
    const gl = canvas.getContext("webgl2");
    if (!gl) return;
    const draw = (now) => {
      gl.clearColor(0.5 + 0.5 * Math.sin(now / 500), 0.3, 0.1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
  };
};
/** Where this file's worker starts from: a Blob of its own code. */
const from = URL.createObjectURL(new Blob([`(${work})()`], { type: "text/javascript" }));

const display = template(`<canvas part="drawn" width="320" height="200"></canvas>`);
export class AFire extends Thing {
  constructor() { super(display); }
  connectedCallback() {
    super.connectedCallback();
    const canvas = this.$("drawn").transferControlToOffscreen();
    this.worker = new Worker(from);
    this.worker.postMessage(canvas, [canvas]);
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    this.worker?.terminate();
    this.$("drawn").replaceWith(this.$("drawn").cloneNode());
  }
}
define("a-fire", AFire);
```

- A worker is no file of its own: every `.js` of an assembly is run on the page. Its code is a function in its
  element's file, started from a Blob of its text, since Preview's frame, of an origin of its own, refuses a worker
  started from an address.
- Start it as here, `new Worker(from)`: with `{ type: "module" }` it doesn't start in Preview, and says nothing.
- The function is run as text, away from its file: it uses no name outside itself, and imports nothing. It is sent
  what it needs (`postMessage`), and sends back what it works out.
- In Preview a worker's `fetch`, `XMLHttpRequest` and `WebSocket` are refused, as the page's are. Live, they aren't.
- `getContext("webgl2")` answers `null` once the browser has no more to give, and it gives a page few: one canvas
  draws many things.
- A canvas is given to a worker once. An element taken off the page (a thing moved into another is) ends its worker
  and puts a fresh canvas in its display, to start again when put back. Listeners go on the element, not the canvas.
- Sound is Web Audio's own nodes. An `AudioContext` waits for a tap: make or `resume()` it in a click's listener. An
  `AudioWorklet` isn't for an assembly: its module is refused from a Blob in Preview, and fails on the page, where
  every `.js` is run.
