# Patterns: a game, a board, a log

## Contents

- [A board is things holding things](#a-board-is-things-holding-things)
- [A move, and an event](#a-move-and-an-event)
- [What is said once](#what-is-said-once)
- [The look, and a phone](#the-look-and-a-phone)
- [A command joins an open desktop](#a-command-joins-an-open-desktop)

Learnt from a dungeon grown in blank (13 Dec 2026), and from what it had to work around. Each is how catboat is
meant to be used, not a new part of it.

In catboat's repository, shown working in `examples/assemblies/dungeon/`, a dungeon an agent is the master of.

## A board is things holding things

- Each square is a thing, and holds what stands on it: a field that is a list of things (`'here'`,
  `json_group_array(json_object('kind', 'a-piece', 'key', p.id, 'fields', …))`). Each piece is a row of the doc of
  its own too, said alike ([The query](query.md), Things inside things).
- Each kind draws itself: a square its ground, a piece its picture, with a `<slot>` in the square's display for
  what stands on it. A piece moved is told inside the square it is on now, and its element is moved there.
- Never an element that draws nothing, read by another that draws everything: there is no event for "the doc
  changed", and a `MutationObserver` over the doc, with each thing telling the page it was drawn, is what a board
  of things holding things doesn't need.
- What each person sees is the view's to say, per `who`: a square out of sight says only what was seen there, and
  holds nothing. The page shows what it is told.
- An agent is told apart from a person by `asks`' `agent` (1 for an agent): a game's master that sees all is an
  agent's view of the same doc.

## A move, and an event

- A move is an edit of what moved: a piece's `x` and `y`, a door's `open`. Its trigger checks it (`raise`) and
  writes it.
- A trigger that does much with what was asked puts it in a table of what is asked, as columns
  (`stride (member, piece, x, y)`), and an `after insert` trigger on that table does it, reading `new.x`, and takes
  the row away when it is done: each value read once, by name, not `new.fields ->> 'x'` in every statement.
- An event is a thing added: a blow, a roll, a word to the table. Add `a-blow` with what it is at
  (`{"at": 105}`), and its `instead of insert` trigger does what a blow does; a log line says what came of it.
- Never a field that isn't kept, written to make something happen (`{"attack": 1}` on a monster): an edit says
  what a thing is now, and which trigger heard it should be plain from the kind and the field.
- A thing writes itself (`this.write(…)`); a page adds through its doc (`<catboat-doc>`'s `write(kind, null, …)`).
  One thing's element doesn't write another thing: the page, which knows what a tap or a key means, writes each
  through its doc (`board.write("a-piece", key, { x, y })`).
- A key the page listens for is its own only outside a field: read the event's `composedPath()`, not its `target`,
  for a key typed in a field in a shadow root (who's in, a name being changed) reaches the page as the element that
  holds the field.
- A step that way means what is there: the page reads the square it would step onto, as drawn, and writes what
  that is (a monster there, a blow; a shut door, `open`; else the step). One at a time: the next waits for the last
  one's answer (`await` the write), for it is worked out from what the last one drew.

## What is said once

- Rows put in once, as a starting board, are a step: `<name>.step.sql`, run once when the assembly is approved.
  Not the migration, which runs at every start, guarded by what happens to be there. The step runs before the
  migration, so it makes the tables it fills first (`create table if not exists`, said as the migration says them).
- A board that can begin again reads where it begins from one table (`start`), which the step fills, so the step
  and the reset say it once between them.
- What several branches or triggers ask alike (who sees which square) is a view of its own, `sight (member, x, y)`,
  joined where it is needed.
- A log that grows is said as its last 50 in the view, by the 50th id from the end:
  `where l.id >= coalesce((select id from line order by id desc limit 1 offset 49), 0)`. Never `limit` on the view's
  rows: many readers' docs may be asked together, and a limit would cut across them. A doc is sent whole to whoever
  opens it.
- A field is never named as an HTML attribute (`hidden`, `title`, `style`, `slot`): on the element it is that
  attribute ([The query](query.md), A thing's fields).

## The look, and a phone

- How it looks is the assembly's stylesheet, each element's parts by `::part()`: not a `<style>` in a script.
- A refusal is said once, by catboat, in `#no`: the page doesn't say it again. It is at the foot of the screen, or on
  a phone at its head, where `main` has a field at its foot.
- page.css gives a look to these parts of a thing in a doc: `action`, `answers`, `armed`, `ask`, `asks`, `does`,
  `keep`, `kind`, `leave`, `name`, `open`, `row`, `sure`, `toggle`, `whose`, `words`. A part named so has
  that look; name one of your own (`who`, not `ask`) for anything else.
- A thing's question has its look from page.css (`asks(…)`); a page's own `<dialog>` has none, and its look is said in
  the assembly's stylesheet, as page.css says a thing's.
- At a desk page.css makes `body` a grid at most `--page` wide (52rem), of two columns: `--nav` (15rem) and the
  rest. Grown from blank, a page's `<main>` is the first of them, so it stands in the 15rem one unless it says
  otherwise. A page of one wide thing (a board, a dashboard) says
  `:root:has(home-page) { --page: 66rem; }` and `main.board { grid-column: 1 / -1; }`, naming its own element
  (`home-page` at `/`, `x-page` at `/x`) and its own `<main>`. On a phone it is one column.
- Every page works on a phone, 375 px wide. A board fits the screen's width: a grid of
  `repeat(16, 1fr)` by `repeat(12, 1fr)` at `aspect-ratio: 16 / 12`, never a size in pixels, each square put in its
  place by its own `x` and `y` (`this.style.gridArea`), so one not seen is a gap and the doc's order doesn't matter.
- Squares of a board on a phone are smaller than a thumb: what is tapped is at least 44 px (a pad of four
  buttons), and what a key does a tap does too. On a phone page.css makes `main` a column as tall as the screen; a
  `main` laid out as a grid says `align-content: start`. Try it on a phone before it is offered.

## A command joins an open desktop

I am writing a note when someone adds Count words. I can count the words I have already typed.

The first assembly's `home-page.js` owns the note and the bar. It offers each command the current text
when clicked. The bar exists as soon as the module runs, so a button can join it before or after the
page connects.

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

Once that assembly is approved, the second needs just a new name, `words.js`.

```js
import { register } from "./home-page.js";

register("Count words", (text) => String(text.match(/\S+/g)?.length ?? 0));
```

The new command imports the desktop. Leave the approved script unchanged so the open page can run
just the addition. Replacing that script reloads the page. Check that the same note still has its text
and the button counts it. Open a fresh page and check that one button appears and counts a new note.
Here the note lives only on the page. The app chooses what `register` offers a command.

In catboat's repository, the two assemblies are `examples/assemblies/desktop` and `examples/assemblies/words`.
