---
name: modelling-catboat
description: Model a new CatBoat app or a change to shared work from people's stories. Use to discover the live docs each person needs, the facts kept once, who may read and write what, the agents taking part and what each person sees change, before writing an assembly. Skip for purely visual edits or routine use of an existing app.
---

# Modelling a CatBoat app

**A doc is the context someone needs to act.** Ask “What do you need in front of you to do that?”
Listen for what they look up, what they compare, what they change and what they expect someone else to see.

Start with one occasion in the person's words. Keep their account separate from what you infer from an
existing app. When the two disagree, show the difference. An implementation can pass tests written from
itself and still miss the point.

## Tell a story someone can contradict

Name who acts, what was true beforehand, the action, and what each person sees change as a result. Include
a person who must see nothing change where it matters. Find a nearby refusal. What does the person keep when
the action fails? What would they do next?

Use the stories the app already has. Ordinary sentences are enough. Keep exploration proportionate to the
change. A request to move a button rarely calls for a new model.

At the MCP endpoint, the assembly's `says` carries the story for whoever approves it, and the rules and refusals
future agents must know live in the app's `instructions` doc (approved assemblies leave `assemblies` and stay in
`code` only briefly as `a-change`).

In catboat's repository, a story is kept as a test in `tests/<app>/story.test.ts`, its title the story's
sentence, written as each who (`.claude/skills/catboat/reference/tests-and-walk.md`), and the docs it touches
are on the map.

## Marshal the docs

Walk through the activity as each participant. Give each doc a name, a reader, the decision it supports,
the things it holds and the writes that make sense through it. Show how someone reaches the next doc.
A page can open several docs at once. The same doc can serve several activities.

- Split docs where readers, access, useful lifetime or the amount someone needs differ. Keep together
  what someone must see together to make a decision. Challenge both a doc per table and a single doc
  holding the whole database.
- Trace a fact across the docs that use it. Identify the shared key, what each reader may learn from it,
  and which values are computed. A doc that leads to another doesn't let its reader into it. Check labels,
  counts, the way back from a thing to what holds it, and disappearance from a list as carefully as the
  detail page.
- For each write ask **which open docs could it just have made untrue?** Follow the consequences to
  other people, other routes and other devices. When two people act at once, walk both write orders:
  what happens if the other person's write arrives just before yours, and just after?

## Derive what the database must keep

Work backwards from the docs and writes to the facts a person recognises, and then to the tables that keep
them. Give each independent fact one home, each thing a stable identity and each relationship its actual
cardinality. If a relationship has facts of its own, name them. A quantity belongs to an order line. The
product it refers to has its own life.

Where people edit the app's own structure — its kinds, fields or layout — keep those definitions separate
from the facts already recorded, matched by stable identity rather than label, so changing the shape changes
what is shown or offered while preserving existing facts. Ask how a new kind or field comes into being and
who may change it, rather than assuming a separate catalogue or role.

Distinguish a live value from a historical commitment. Ask when a quoted price becomes an agreed price
if the answer affects the story. Derive totals in the query where possible. Keep a snapshot when the
story requires the earlier fact to survive a later change.

Choose the doc through which the person acts. State which facts must change together and which rules must
still hold at the instant of writing. Recheck those rules in the write, including permission and competing
claims on the same resource. A live display can be out of date. Give a refusal in the person's words.
Preserve their work wherever the story permits.

## Decide what is a doc and what is a cell

Where the app serves compute, a member also keeps cells: values, and formulas over other cells, kept up as they
change. Ask of each value in the story where it comes from and who may change it.

- What the app holds as fact and members share as one is a doc: its rules are triggers, and it is refused in the
  app's words. Who is coming to supper is a doc.
- What is worked out from it for a member, or comes from outside, is a cell. The cost of supper is a formula over a
  `doc` source that brings the guests in; the euro rate is a `fetch` source; the time is a `cron`. A formula reaches
  no clock, network or host, so whatever it needs from those comes in by a source.
- A cell writes no doc. If a worked-out value must change what others are allowed to do, it is the query's to derive,
  not a cell's.
- A cell is its member's own until they share it, with one member or with everyone. Say who should see it.
- A fetch that needs a key names a credential the member gives at their own page. An agent never holds one: name
  the credential the story needs, and ask the person to give it.
- Say how each cell should show (a number, money in a currency, a list as a line), so its type is written with it
  and never guessed.

## Name the people and agents

For each kind of member the app names, say which rows and fields they read, which actions they may take and
under what conditions. For an agent, name the person it works for, what prompts it to act, the docs it needs,
what it may decide, and where it must hand back to a person. Distinguish an agent helping to build the app from
one taking part in it. Introduce a separate agent only when the work calls for one.

Use the same SQL views and write rules for every way in. Express a real difference in authority in SQL.
Test it as the who of each link that lets someone in. Explain available actions, their consequences and
refusals in the app's `instructions` doc. Instructions and hidden controls cannot enforce a permission.

## Work an example through

Peter changes his order from three chairs to twelve while Nora is looking at the van's remaining capacity.

- Peter needs the catalogue, his order and a delivery schedule together. His order line identifies the
  product and supplies the quantity. The catalogue supplies the volume per chair. The schedule can show
  which slots fit without giving Peter the names or addresses on other orders.
- Does selecting a slot reserve space? If it only suggests a slot, changing quantity can change which
  slots fit while leaving Nora's booked load unchanged. If it reserves space, changing quantity may need
  to change the reservation too. Ask before treating those two stories as the same.
- Suppose the agreed rule is that a booked order must fit. If each chair occupies one unit and five
  units remain free, nine more cannot fit. Keep the original three and their booking. Tell Peter how
  much room remains. Nora must see no extra load. If nine units are free and two people simultaneously
  claim them, show that only one succeeds. Count the existing reservation only once.
- Ask whether Peter's agent can change a booking or only suggest alternatives. Exercise that distinction
  through its MCP endpoint. Only introduce an agent if Peter wants one.

## Put the model to work

When growing a running app, ask “Can this change be expressed as an addition to what is already running?
What would the application need to expose to make that possible?” Name what someone might have in hand
when the change arrives and check that story on an open page and again on a fresh one. For an example,
see the desktop in `patterns`.

For a design request, give the smallest useful account of the story, the docs and what leads from one to
another, the facts, who may do what, and what each person sees change. Surface unresolved choices with an
example of how each changes what someone sees. Stop at the design when that is what was asked for.

The design ends as the map: each doc's route, its kinds, who reads it, who writes what, and a rule in a line.
The person approves the map before anything is built. At the MCP endpoint, a small change is confirmed with the person
in words, and what the assembly says carries it.

In catboat's repository, the map is drawn by `docs/<app>/map.ts` (step 1 of the `catboat` skill,
`.claude/skills/catboat/SKILL.md`), and the building instructions are that skill and its references.

For an implementation, translate the decisions directly into the docs' SQL views and triggers, web
components and the app's `instructions` doc. At the MCP endpoint, the references `read_instructions` lists say how each
part of an assembly is written. The story and the map are enough to build from: nothing between them and the SQL.

Test the story on a copy: check refusals, what the page displays, and what an agent reads. Because each
person's Preview frame has its own copy, check what reaches another person across two members of a disposable app
(or in the story test in a checkout). If only the SQL was exercised, say so. The person approves the tested
change separately from the map: only they approve it. When the prototype reveals a misunderstanding, revise
the story with them and test the change again.
