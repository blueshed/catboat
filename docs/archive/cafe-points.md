# What the café was to be

Fifteen points about the [café](../../examples/cafe), as they were left on 9 December 2026 in the store of `examples/spec`, the
example that held a spec as points to be ticked one by one, each by its number there. It was retired in 0.4.0 (review
046, finding 19). What the café does now is said by its own SQL.

## Ticked

- (1) A who is a bearer: whoever holds the link. A member, or a single order.
- (2) The customer isn't anonymous. They are known by one thing, the order they hold; its link is the order's own.
- (3) A role is the documents you're given. Front of house has its own, the kitchen has its own.
- (4) Roles add. Someone with two roles has both documents; nothing switches between them.
- (5) The menu is the one shared document: front of house and the kitchen both write it, and the count of each dish.
- (6) To read, or to read and write, is a fact of a who and a document. Not of each row.
- (7) A role is kept from another's work by not having its document. A write through it changes nothing.
- (8) The café asks one thing of `src/`: a page's socket may come in by a link in the page's own address, so Ana can check a
  customer's link and stay Ana.
- (10, on 9) Diners shouldn't have to decode kitchen words like bump or the pass: trade words are for staff, with pay and
  paid added, and the customer's order link shows plain status words.
- (13) Any page addressed by a link (like a customer's order) sends `Referrer-Policy: no-referrer` and hides staff names,
  keeping the bearer's link to that one read-only ticket.

## Not ticked

- (9) The café's words are the trade's, for staff: ring in, ticket, fire, bump, the pass, run, void, count, 86, pay and
  paid. The customer's order says only Preparing, then Ready. No others.
- (11) Count on the menu is what was prepped; what's left is derived by subtracting tickets not voided. Ringing in refuses
  if nothing is left or the dish is 86'd, and voiding gives the portion back.
- (12) A ticket keeps each item's name and price (in whole pence) as rung in, so later menu edits never rewrite a check.
  Paying is independent of the kitchen's state, and a paid ticket can't be voided.
- (14, on 11) What's left shouldn't be worked out from every ticket not voided: yesterday's tickets would count against
  today's prep. The count is a number that goes down and comes back, and the kitchen giving a count again just sets it.
- (15, on 12) Not yet to paying apart from the kitchen's state: in the story, Cara takes the money after she runs it, and
  the order's life is one line. Pay-first is real in cafés, but it makes two lines.
