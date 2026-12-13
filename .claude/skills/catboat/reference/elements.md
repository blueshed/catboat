# Elements: a thing drawn

## Contents

- [A kind's element](#a-kinds-element)
- [From fields to element](#from-fields-to-element)
- [Fields written where they stand](#fields-written-where-they-stand)
- [Writing, and asking first](#writing-and-asking-first)
- [What the person may do](#what-the-person-may-do)

In catboat's repository, shown working in `examples/northwind/components/`. The smallest is `a-sum.ts`; fields
are `fields.ts`. The examples here are JavaScript, as an assembly's web components are.

## A kind's element

Each kind is an element of its name, made from `Thing`. Its display is a shadow DOM of named parts, and its
fields are its attributes:

```js
import { define, template, Thing } from "catboat/thing";
import { money, to } from "./fields.js";

const display = template(`<a part="open"><span part="words"></span><span part="figure"></span></a>`);
export class ASum extends Thing {
  static observedAttributes = ["employee", "name", "total"];
  constructor() { super(display); }
  render() {
    this.$("open").href = to(`employee/${this.getAttribute("employee")}`);
    this.$("words").textContent = this.getAttribute("name");
    this.$("figure").textContent = money(this.getAttribute("total"));
  }
}
define("a-sum", ASum);
```

- List every field it draws in `observedAttributes`, and `key` where it uses its key. A field not listed never
  draws it again.
- `render()` draws it from its attributes, once after all that change together: a line told its qty and its
  subtotal draws once. Override `render`, not `attributeChangedCallback`.
- An element that needs the change itself (which attribute, what it was) overrides
  `attributeChangedCallback(name, was, now)` and calls `super.attributeChangedCallback()` first
  (`src/a-member.ts`).
- Off the page, it doesn't draw: it is in no doc. It draws when it is put on the page. An element with its
  own `connectedCallback` calls `super.connectedCallback()` first (`src/a-member.ts`).
- `this.$("words")` is a part of its display, by name: one name among the part's (`part="does drop"` is
  `this.$("drop")` too).
- `render()` draws nothing unless it is overridden: an element that draws nothing of its fields needs none.
- A row in a list is an `<a part="open">` to its own doc (`#/order/11074`). The router marks the open one.
- Draw an `<a>` to another doc only where the reader may go. Northwind's `link(a, doc)` (`fields.ts`) leaves
  the words alone where `doc` is null.

## From fields to element

- Each of its fields is an attribute, as text. Read a truth as `this.yes("open")` (it says `1`: `"0"` is text,
  and true) and a number as `this.number("qty")` (null where it says nothing).
- Its key is its `key` attribute.
- A field that is null or absent has no attribute: read `this.getAttribute(k) ?? …`. Each drawing takes away an
  attribute it drew that its fields no longer say, and leaves any other: the page's, or the element's own.
- An object or a list that isn't things is JSON text: `JSON.parse(this.getAttribute("shippers") ?? "[]")`.
- A thing it holds is a child element, drawn by its own element. Show held things with a `<slot>` in the display.
  Without one, they are there but not seen.

## Fields written where they stand

- `this.fillIn(field, value)` shows a thing's field in an input, and leaves it alone while someone is typing in it.
  When they leave the input, it shows what the doc says.
- `this.names(input, name)` writes words from an input where it stands. `this.counts(input, name)` writes a whole
  number. Return writes; Escape puts it back. What isn't one writes nothing. Both are `this.edits(input, name, read,
  shown)`: what the input says is `read` (`undefined` writes nothing, `null` empties the field), and what the doc says
  is `shown` in it.
- `this.named(input, mine, name)` shows a name, read-only unless `mine`.
- Northwind's `Fields` (`fields.ts`) does this for a form of inputs: `field(key, label, as)` in the display, and
  `this.fill(mine)` in `render`, each input by `this.edits`. Money is typed in dollars and written in cents.
- `typed(input, write)` (`catboat/thing`) adds what's typed, on Return: `write` is given the words and answers the
  write, and the input is emptied once it is done (`sent`). `typed($("new-list"), (name) => lists.write("a-list", null,
  { name }))`.

## Writing, and asking first

- An element never writes a table. `this.write({ qty: 20 })` asks its doc to change some of its fields, and
  `this.write(null)` asks it to take it away. A thing held writes where it stands, by its own kind and key. It
  answers `""` once done, or why not, which is a `no` event on the element too: `if (await this.write(…))` puts
  back what it showed. A field whose words are written is emptied by `sent(write, field)` (`catboat/thing`), once
  done; refused, it keeps them, to be put right.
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
- `icon(PERSON, part, label)` and `icon(AGENT, …)` draw a person and an agent. `CLIP` is a paperclip for giving a
  file.
- `qr(text, label)` (`catboat/qr`) is a QR code of `text`, up to 271 bytes, as one inline `<svg>`: a page's link,
  to be scanned from the screen or printed.

## What the person may do

The trigger decides, the fields say it, and the stylesheet shows it. An element knows of its reader only what its
doc says to them: a field such as `mine` or `open`, said in the view for each who. Hide what the fields say can't be
by the element's attribute, in the stylesheet:

```css
an-order-line:not([open="1"])::part(drop) { display: none; }
```

(`northwind.css`). Not by `hidden`: page.css gives each `does` part its `display`, which `hidden` doesn't
override. Grey a field in the element, `input.readOnly = !this.yes("open")`. A refusal is for what slips past,
never for what the page offered.
