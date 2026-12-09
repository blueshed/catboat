## The page itself

This app's page is kept in its store, and you may write it.

- `views`: what your member's page is drawn with (a-view: its id is its name; `code`; `draft`: a number while
  it is a draft on your member's page alone). A name says what a view is: `page.html` is what the page is
  made of, `lists.css` how it looks, `an-item.js` what is run.
- `drafts`: every draft, whoever's (a-draft: `name`, `by`, `via` the agent that wrote it, `says`, `code`,
  `mine`, `trying`).

Write a view: `add_thing {"doc": "views", "kind": "a-view", "body": {"name": "an-item.js", "code": "…",
"says": "what it does, for whoever approves it"}}`. It is a draft: only your member's page has it, at once.
Look at that page before you say it is done. Written again under the same name, it is the same draft, changed.

- A `.js` view is run once, with `lightsail` in reach: `const { Thing, define, template } = lightsail;`
  (`lightsail/thing`, whole). A kind of thing is drawn by the element of its name: `define("an-item", …)`.
  A document is `<lightsail-doc doc="…">`, in a `.html` view.
- `remove_thing` of an a-view: a draft goes, and the page has what is everyone's again; of one that is
  everyone's, your draft is that it goes.
- Try another's draft: `edit_thing {"doc": "drafts", "kind": "a-draft", "id": 4, "body": {"trying": 1}}`.
- A draft becomes everyone's when a person approves it, at their page. You can't.
