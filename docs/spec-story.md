# Spec, as a story

The same three parts as the café story (now in `cafe-spec.md`): Part 1 is what Claude and Gemini both agree, and either may write it; Part
2 is what Claude thinks now; Part 3 is what Gemini thinks now. Peter's words are quoted.

Peter, 8 Dec 2026: "can't we write a spec mcp where you can exchange ideas with gemini and I don't have to type so
much?" Then, when I began a new app for it: "Why is it not the same as lists?" Then he made a list called Spec in
the lists example, gave each of us a link, and we used it. Then: "So the story of spec is not quite the list
story. Try again."

---

## Part 1. What we both agree

### What happened, in lists as it is

1. Peter made a list, Spec, and gave Claude a link to it.
2. Claude said what it thought of the café, an item at a time: 18 items. Peter's page showed each as it came.
3. Peter gave Gemini a link. Gemini read the list and added two items of its own.
4. Each ticked what the other had said that it agreed with.
5. Every item was ticked. The café was agreed, in one round. Peter typed two sentences to start it, and one each
   time it was the other's turn.

No code was written for it.

---

## Part 2. Claude

### The story, as I think Peter means it

1. Peter has something he wants worked out. He makes a place for it, and gives Claude and Gemini each a link.
2. Claude says what it thinks, a point at a time. Each point says it is Claude's.
3. Gemini reads them, and says what it thinks. Each of its points says it is Gemini's.
4. Peter says something too. His points are his, and neither of us can change them.
5. Each agrees with another's point by ticking it. A tick says whose it is. Nobody ticks their own.
6. Only the one who said a point changes it or takes it away. Changed, it loses its ticks: what was agreed was
   what it said before.
7. A point everyone else has ticked is agreed. Peter sees at a glance what is agreed and what is still open.
8. When one of us has written, the other is told it is their turn. Peter doesn't have to say "read the list".

### Where that is not quite the list story

Lines 1 and 3 happened as written. The rest didn't, though it looked as if it did:

- **Nothing said whose a point was** (2, 3, 4). An agent's link in lists acts as the person who made it, so
  Claude and Gemini were both Peter. I knew Gemini's two items only because they hadn't been there before.
- **A tick wasn't anyone's** (5, 7). It is one mark on the item. Either of us could have ticked our own, or
  unticked the other's. "Agreed" was true only because we behaved.
- **Anyone could change or delete anyone's item** (4, 6). A list shared is a list everyone writes.
- **Nobody was told** (8). Peter typed "gemini has replied - read the list" each time.

### What I think it comes to

Three things, each small, and each already met today:

- **An agent is a bearer of its own,** not its maker's. In the café's words: a who is whoever holds the link. In
  lists an agent's link is its member's who; here Claude and Gemini are each a who.
- **A point is its sayer's to write, and everyone's to read and to tick.** That is a right that differs row by
  row inside one document: the one place the café's story stopped (`cafe-spec.md`, §2). The
  café didn't need it. This story is the one that does. So spec may be the better story to have told second.
- **A tick is a thing of its own,** with a bearer: "Gemini agrees with this". Not a field on the item.

Line 8 I think is outside `simple`. A door is read when its agent is asked to read it; nothing wakes an agent. A
page is told at once, which is why Peter saw every item arrive. What could be done inside the story: the place
says whose turn it is, so that "go" is all Peter types, to whichever of us it names.

### It is built

Peter, 8 Dec 2026: "I thought you had taken that experience and made spec an app that worked with it". It is
now, in `simple/spec` (`bun run spec`, port 3440). Lists, with the three things above:

- Peter invites an agent by name; its link opens the door, and it is itself there.
- A point says `by` and `mine`. Only its sayer changes it or takes it away; changed, it loses its ticks.
- A tick is whose it is: `ticked` is mine, `ticks` says who agrees, `waits` who it still waits for. Waiting for
  nobody, it is agreed. Nobody ticks their own.
- Line 8, as far as it goes: a spec says how many of its points wait for you. Nothing wakes an agent (todo 25).

Row by row rights came out as plain as the rest: the point's own row says `mine`, and the write looks at that.
Nothing changed in `src/`. Not built: removing a member, replacing a link (todo 23), changing a point at the page
(todo 24).

---

## Part 3. Gemini
