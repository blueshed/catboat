# Elements: a thing drawn

## Contents

- [An element for each kind](#an-element-for-each-kind)
- [From fields to what is seen](#from-fields-to-what-is-seen)
- [A button that writes](#a-button-that-writes)
- [Taking away, and asking first](#taking-away-and-asking-first)
- [Fields to type in](#fields-to-type-in)
- [Things it holds](#things-it-holds)
- [What the person may do](#what-the-person-may-do)
- [Other help](#other-help)
- [A canvas, a worker, and sound](#a-canvas-a-worker-and-sound)

In catboat's repository, this is shown working in `examples/northwind/components/`: the smallest is `a-category.ts`, and a
form of many fields is `fields.ts`. There they are TypeScript. The examples here are JavaScript, as an assembly's are.

## An element for each kind

A thing of kind `a-sum` is drawn by the element `a-sum`, a class that extends `Thing`:

```js
import { define, template, Thing } from "catboat/thing";

const display = template(`<a part="open"><span part="words"></span> <b part="figure"></b></a>`);

/** What someone has sold: their name and the total. */
class ASum extends Thing {
  constructor() {
    super(display);
  }
  render() {
    this.$("open").href = `#/person/${this.getAttribute("key")}`;
    this.$("words").textContent = this.field("name");
    this.$("figure").textContent = `€${(this.number("total") / 100).toFixed(2)}`;
  }
}
define("a-sum", ASum);
```

- `display` is its shadow DOM, which is open. Name each part with `part="…"`: `this.$("words")` finds it here, and `a-sum::part(words)`
  styles it in the stylesheet. A part may have two names, `part="does more"`, and is found by either. Put no `<style>` in it.
  `page` lists the part names that have a look already.
- `render()` runs when the thing is put on the page and each time its fields change. It sets everything from the fields.
- Add listeners once, in the constructor, never in `render()`.
- If you write a `connectedCallback` or `disconnectedCallback`, call `super`'s first. Don't write `observedAttributes`.
- To see one field change, with its old value, write `changed(name, was, now)`.
- Name a kind for what it is (`a-song`), not how it looks (`a-box`), and keep colours and widths out of its fields.

## From fields to what is seen

Each field is an attribute, `data-<field>`, in lower case. The key is the attribute `key`.

- `this.field("name")` is text, or `null` where the field isn't there. `this.number("qty")` is a number or `null`.
  `this.yes("done")` is whether it says `1`. In JavaScript the text `"0"` is true, so ask `yes`.
- A list or object of plain values is JSON text: `JSON.parse(this.field("tags") ?? "[]")`. An empty list is no attribute at
  all, as `null` is, so always say what to read in its place.
- The app sets and removes every `data-*` attribute, and no other. Mark something of the page's own with a class.

## A button that writes

`this.write(fields)` asks for an edit of this thing. To add a thing from here, use its doc: `this.doc.add(kind, fields)`.

```js
const display = template(`<span part="name"></span><button part="action" type="button">I'll bring it</button>`);
// in the constructor
this.$("action").addEventListener("click", () => this.doc.add("an-offer", { dish: Number(this.getAttribute("key")) }));
```

- `write`, `add` and `patch` each answer once the server has: `""` when it is done, or the words of the refusal. The page
  shows a refusal by itself. Put back what you showed too soon: `if (await this.write({ done: 1 })) this.render();`.
- `this.write(null)` takes the thing away. `this.patch([…])` sends RFC 6902 operations, with a `test` for what must still
  be so.
- `this.doc` is the `<catboat-doc>` the thing is in, and may be a list or the thing's own page.

## Taking away, and asking first

`drop(label)` is a small × that takes the thing away. `label` is what it is called for someone who can't see it. It works
without a listener.

```js
import { asks, define, drop, template, Thing } from "catboat/thing";

template(`<span part="words"></span>${drop("Take it away")}`); // at once
template(`<span part="words"></span>${drop("Take it away", "Sure?")}`); // tapped twice: it reads "Sure?" between
template(`<span part="words"></span>${drop("Take it away")}${asks("Take {name} away?", "Take away")}`); // in a dialog
```

`asks(question, yes)` is a dialog with two buttons, Cancel and `yes`, so say "Call it off" of what is itself a cancelling.
`{name}` is the thing's `name`. For another button that should ask first, wire it once in the constructor. Its second argument
is what is written on a yes (`null` takes the thing away), and its third, where you give one, is what `{name}` says. A thing has one such dialog and so
one question: beside such a button, give the × words of its own, `drop("Take it away", "Sure?")`.

```js
this.ask(this.$("ship"), { shipped: 1 }, () => `order ${this.getAttribute("key")}`);
```

Never use `alert`, `confirm` or `prompt`: some browsers show nothing, and answer no.

## Fields to type in

- One field, written where it stands. In the constructor, `this.setName(input, "name")` for words, or
  `this.counts(input, "qty")` for a whole number, which may be below zero: anything else isn't written. In `render()`, `this.nameOf(input, this.yes("mine"), "name")` shows it, and
  lets it be changed only where its second argument is true. Return, or leaving the field, writes it. Escape puts it back.
- A form with a Save button. In `render()`, `this.fillIn(input, this.field("name") ?? "")` for each field shows what the doc
  says, and leaves alone what someone is typing. On `submit`, write them together: `this.write({ name: …, qty: … })`. If you
  wait for something before that, say which submit it answers: `this.write(fields, e)`. A `<button type="reset">` puts back
  what the doc says.
- A form that adds a thing is the page's (`page`): `adds(form, (says) => doc.add("a-list", says))`.

## Things it holds

A thing that holds others (`query`) has them as child elements, each drawn by its own class. Show them with a `<slot>` in
the display:

```js
const display = template(`<h2 part="title"></h2><slot></slot>`);
```

For two lists in one thing, give the holder two places, `<slot></slot>` and `<slot name="waiting"></slot>`, and let each held
thing say which is its own, in its `render()`:

```js
this.slot = this.yes("waiting") ? "waiting" : "";
```

## What the person may do

The trigger decides. The view says so in a field. The stylesheet shows it:

```css
a-job:not([data-mine="1"])::part(drop) {
  display: none;
}
```

Offer nothing that would be refused.

## Other help

- `icon(PERSON, part, label)`, and `AGENT`, `CLIP` (a file), `COPY`, `QR_CODE`, from `catboat/thing`, are small drawings.
- `file()`, from `catboat/thing`, in a display lets the thing hold a file in its field `file`: the picture, or a link to the file, with
  buttons to give it one and take it off. To do it yourself, `this.doc.keep(file)` keeps a file and answers its name, to write in
  a field, and `this.doc.href(name)` is where to read it.
- `qr(text, label)`, from `catboat/qr`, is a QR code as an `<svg>`.
- `address(path)`, from `catboat/thing`, is a path of the app as a whole address, for a link to copy or to show as a QR code:
  the page's own, at the host name that the server's setting `LINK_HOST` says, where it says one. In a Preview there is no address
  to give, and it throws.

## A canvas, a worker, and sound

An element may draw on a `<canvas>`, with WebGL2 too, and work in a worker. Written this way it runs in Preview as it does
live:

```js
/** What the worker runs. It is sent what it needs, and uses no name from outside itself. */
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
const from = URL.createObjectURL(new Blob([`(${work})()`], { type: "text/javascript" }));

const display = template(`<canvas part="drawn" width="320" height="200"></canvas>`);
class AFire extends Thing {
  constructor() {
    super(display);
  }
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

- Start a worker from a Blob of its own code, as here, and without `{ type: "module" }`: Preview refuses it otherwise.
- A canvas is given to a worker once. So when the element leaves the page, its worker ends and a fresh canvas takes its
  place. Put listeners on the element, not the canvas.
- A browser gives few WebGL contexts: draw many things on one canvas.
- Sound is Web Audio. Make or `resume()` the `AudioContext` in a click's listener. An `AudioWorklet` doesn't work here.
