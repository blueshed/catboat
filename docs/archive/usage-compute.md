# Using compute: what we've found so far

Notes from looking at compute as the person using it, not as code. Paused on 21 December 2026. Nothing here is built
in catboat: what was tried was tried in a scratch copy, on the harbour example. The idea is
[deferred](../deferred.md#aa-a-guess-said-to-be-one). How compute works is the
[guide](../guide.md#compute)'s.

## The question

Can someone who can't read code watch Claude build something for them, and tell, in time to say so, that it has got
them wrong?

**We don't know yet.** They can't check a formula, but they do know their own facts. So the idea is that Claude shows
what it has assumed about them as it builds, and they put it right. Two things have to be true:

1. **Claude knows when it is guessing.** If it marks some guesses and misses others, the page looks honest when it
   isn't, which is worse than no marks.
2. **Seeing the guesses helps.** The person has to notice the ones that matter and correct them, without feeling
   nagged. If they press "That's right" every time, it is a cookie banner.

Neither has been tested.

## What it was like to watch

I wrote a party budget through the agent's door, a piece at a time, and watched the page as its member, on `307d2dd`:

| What happened                                                                             | Now                                      |
| ----------------------------------------------------------------------------------------- | ---------------------------------------- |
| The page didn't change, and nothing said an agent was at work                             | Not looked at again                      |
| Compute listed the cells by name, so the answer came before what it was worked out from   | Still in name order                      |
| Formulas showed as code, with no word of who wrote a cell or why                          | Not looked at again                      |
| A form I had open moved as the agent wrote, and my click landed on "Shared with everyone" | Changed in `71cd23f`: an open card stays |
| Saving my value silently replaced the agent's newer one                                   | Changed: the card says so first          |
| My Undo couldn't reach what the agent had written                                         | Changed in `8cf503b`: it can             |

The last column is from reading the code and the changelog, not from watching again.

pips shows each piece on a canvas as it is made, already working, and a value can be corrected in place. That was
better to watch. But it shows the machinery (`max_wind`, `true`), and a number the agent made up looks just like a real
one.

## What others have found

Mostly small studies, and mostly of people who code or design. I found none of someone watching their own live app being built.

- Designers left an agent alone in 30% of turns and only watched in 14%
  ([12 designers](https://arxiv.org/abs/2603.02050)). Of [12 people](https://arxiv.org/abs/2507.22358)
  using a web agent, one said that having to watch it the whole time defeated the point.
- Splitting the work into stages gave people more control but no more success, and stages with a lot in each
  overwhelmed them ([18 coders](https://arxiv.org/abs/2407.02651)).
- With the steps set apart, 8 of 9 people who don't program caught a plain flaw, against 5 of 10 in an earlier round
  without. In that earlier round, people overlooked what was missing, and no one spotted one feature that was
  ([study](https://arxiv.org/abs/2508.06484)).
- Making people stop and think cut some of their over-trust, and they liked least the designs that cut it most
  ([199 people](https://arxiv.org/abs/2102.09692)).

What I take from it: show a working result early, don't rely on constant watching, and say what was left out, because
people may not spot it.

## The idea: an ask

From Pips & Pears: everything an app needs is an ask of someone. The world is asked for the wind, a member for
how much is too much, compute for the answer. While Claude builds, the person sees what is being asked, of whom, and
what is still open. Later, the same list is how they look after the app.

The harbour shows why it matters. Each sailor's limit starts at 18 knots, a number from `harbour.needs.json`. Once set
up, it is stored as theirs and shared with the crew, so the page can say "12 knots, within Ben's 18" when Ben never
said 18.

## What was decided

- **Claude guesses and carries on**, and the guess is marked as the person's to answer.
- **Once they have answered, Claude only suggests.** The answer stands until they change it.

## What was tried

A need could say what it asks: `{ "json": 18, "ask": "How much wind is too much for you?" }`. With an ask, the value is a
guess until its member says "That's right" or gives their own.

- **The page said so.** "We sail, if 18 knots is right for you and Ben." Each part of the "if" went as that sailor
  answered, on both their pages.
- **The mark travelled** to every formula that read the guess, by the same road as `trouble`.
- **An agent couldn't answer for its member**, or change, remove or replace an answer. It could leave a suggestion with
  its reason, to keep or use.
- **Preview named what nobody gave.** For the harbour as it is now: "Nobody gave these: harbour/max_wind 18". It was at
  the end of a long paragraph, and easy to miss.

This shows that catboat can hold a guess and carry it. It doesn't show that doing so helps anyone: the app was already
built, I wrote the ask myself, and I played the agent.

## What it turned up

- **Guesses hide in formulas.** The harbour won't sail with fewer than two aboard. That 2 is inside the verdict's
  formula, and Preview's list doesn't find it. This is the most serious one, as it is the first thing that has to be
  true.
- **An answer can be made not to count.** An agent couldn't change it, but could stop sharing it, and it was then
  missing from what the rest of the crew's formulas read. It could also rewrite the formula that reads it.
- **Undo can turn a guess into an answer.** Undoing Ben's 11 put back the 18 as if he had said it. The page worked round
  it by writing the value and the answer together; catboat would have to hold it.
- **The mark says too much on its own.** A verdict reads everyone's limits, so it carries the guesses of people ashore,
  and of limits that couldn't change the answer. The harbour's page had to work out which mattered.
- **Telling your agent isn't answering.** If a member says "make it 10" to Claude, Claude's 10 is still a guess, or only
  a suggestion, until the member says so on the page.

## What to do next

Test the question itself before building any more of this. Someone asks for something small that they really want, and
Claude builds it in front of them, its guesses appearing as it makes them. Then compare what it got wrong about them
with what the page had said.

If they find mistakes the page never showed, or showed and they missed, the idea fails as it stands. Someone who
writes code first, then someone who doesn't.
