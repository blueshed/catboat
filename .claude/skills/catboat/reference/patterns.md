# Patterns: a game, a board, a log

## Contents

- [A board](#a-board)
- [A move, and an event](#a-move-and-an-event)
- [A log](#a-log)
- [A command joins an open page](#a-command-joins-an-open-page)

In catboat's repository, these are shown working in `examples/assemblies/dungeon/`, a dungeon an agent is the master of, and
in `examples/assemblies/desktop/` and `examples/assemblies/words/`.

## A board

- Each square is a thing that holds the pieces on it (`query`, Things inside things). A square draws its ground, with a
  `<slot>` for what stands there. A piece draws its picture. A piece that moves is held by its new square, and its element
  moves there by itself.
- What each person sees is the view's to say. A square out of sight says only what was seen there, and holds nothing.
  `asks.agent` tells an agent from a person, for a game whose master is an agent and sees everything.
- What many branches and triggers ask alike, as who sees which square, is one view: `sight (member, x, y)`.
- The board fits the screen: a grid of `repeat(16, 1fr)` by `repeat(12, 1fr)` at `aspect-ratio: 16 / 12`, never pixels.
  Each square puts itself in place by its `x` and `y`, with `this.style.gridArea`, so the order of the doc doesn't matter.
- On a phone a square is smaller than a thumb. Give a pad of buttons at least 44px high that does what the keys do.
- First rows, as a starting board, go in the migration. If the board can begin again, keep where it begins in a table of its
  own, `start`, which both the migration and the reset read.

## A move, and an event

- A move is an edit of what moved: a piece's `x` and `y`, a door's `open`. Its trigger checks it and writes it.
- Something that happens is a thing added: a blow, a roll of a die. `a-blow` is added with what it is aimed at, and its
  trigger does what a blow does. Don't edit a field that isn't kept (`{"attack": 1}`) to make something happen.
- Where a trigger does much with what was asked, insert that into a table of its own, `stride (member, piece, x, y)`. A
  trigger `after insert` on it does the work from `new.x`, and deletes the row.
- The page knows what a key or a tap means, and writes the piece through the doc: `board.write("a-piece", key, { x, y })`.
  A step towards a monster is a blow, and towards a shut door it opens the door: read what is drawn there.
- Take one step at a time: `await` each write before the next, as the next is worked out from what the last one drew.
- Listen for keys on the page, and leave alone those typed in a field: `if (e.composedPath()[0].matches?.("input,
textarea")) return;`. `e.target` is not enough, as a field may be inside another element.

## A log

A line says what came of each event, written by the same trigger. The doc says the last 50 (`query`, Speed). A doc is sent
whole to whoever opens it, so don't say them all.

## A command joins an open page

Someone is writing a note when a new command, Count words, is approved. It should join the page without losing what they
have typed.

The first assembly's `home-page.js` has the note and a bar, and offers a way in:

```js
const bar = document.createElement("div");
const note = document.createElement("textarea");
note.setAttribute("aria-label", "Note");
const answer = document.createElement("output");

export function register(label, run) {
  const button = document.createElement("button");
  button.textContent = label;
  button.onclick = () => {
    answer.value = run(note.value);
  };
  bar.append(button);
}

customElements.define(
  "home-page",
  class extends HTMLElement {
    connectedCallback() {
      this.append(note, bar, answer);
    }
  },
);
```

The second assembly is one new file, `words.js`:

```js
import { register } from "./home-page.js";

register("Count words", (text) => String(text.match(/\S+/g)?.length ?? 0));
```

An open page runs a new script where it stands. A script that is replaced makes the page load again. So leave the first file
as it is, and add. Try it on a page already open and on a fresh one.
