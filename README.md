<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/artwork/catboat-logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/artwork/catboat-logo-light.svg" />
    <img alt="catboat" src="docs/artwork/catboat-logo-light.svg" width="256" height="72" />
  </picture>
</h1>

**Realtime multiplayer apps for small groups and their AI agents, grown while they are used.**

CatBoat gives you a page that you and the people you invite share. You tell your AI agent what you want on it. Each change
it writes waits for you: you try it in **Preview**, on a copy of your data, and it is live for everyone once you press
**Approve**.

It is for families, clubs, small teams and their agents. It isn't for a public site used by thousands of strangers.

https://github.com/user-attachments/assets/738bd05c-98cc-4b90-a65a-260ea717d3e7

## What you have before you ask for anything

- **People, by invitation.** The first member is the owner. Anyone who is in can invite someone else with a link, and give
  anybody theirs again: copied, or as a QR code for another device. There are no passwords and no sign-up forms.
- **Everything live.** What one person writes, the others see at once.
- **Your agent beside you.** Give an agent a link of its own, and it sees what you see and can change what you can change. It
  can't invite people or approve a change to the app.
- **Undo.** Step back through your own changes, and those your agents made.
- **Pictures and files**, in an app that asks for them.
- **Compute.** Keep a number, work one out from what others share with you, or bring one in: the time, the weather, a share
  price, an answer from Claude. When it changes, whatever is worked out from it changes too.
- **It is yours.** The app and its data are in one store that you keep: an SQLite file, or a PostgreSQL database.

## Start with a blank page

**In your browser:** [try Blank on Nibrun](https://github.com/blueshed/blank#on-nibrun), for 15 minutes without an account.

**On your own machine:** install [Bun](https://bun.sh), then:

```bash
bun create blueshed/blank my-app
cd my-app
bun run dev
```

Open the first address it prints in your browser. You are in, as the owner, and the page shows a command that gives Claude
its way in. Run that where you use Claude Code, and ask for what you want:

> We’re having Sunday supper. Put lemon tart and sourdough on the menu. Any of us can offer to bring a dish, and we all see
> who is bringing it.

The change waits at the top right of your page, behind a button that says **1 assembly**: that is CatBoat's word for a change
to the app. Open it, press **Preview** to try it, then **Approve**. To invite someone, open the menu at your avatar and type
their name.

**So that others can come in,** put it somewhere they can reach:
[Railway, Google Cloud or Nibrun](https://github.com/blueshed/blank#on-railway).

## Examples

```bash
git clone https://github.com/blueshed/catboat
cd catboat
bun install
```

| Example                                        | What it shows                                                                                                                                                                             | Start it                                                        |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| **[Lists](examples/lists)**                    | **People share something live.** What one writes the others see at once; with pictures, undo, and a link for each one's agent                                                             | `bun run dev`                                                   |
| **[The café](examples/cafe)**                  | **Each sees their own part.** Front of house, the kitchen, and a customer who follows their order by its link, with no account ([try it on Nibrun](https://nibrun.com/apps/catboat-cafe)) | `bun run cafe`                                                  |
| **[Northwind](examples/northwind)**            | **A whole business.** 830 orders and all they lead to; you see those taken by you, or by anyone below you, and a customer sees their own                                                  | `bun run northwind`                                             |
| **[Blank](examples/blank)**                    | **An app grows while it is used.** An agent writes the next piece, you preview it on a copy of your data, and it is live when you approve it                                              | `bun run blank`                                                 |
| **[The harbour](examples/assemblies/harbour)** | **It works things out from what is so now.** The wind at Cowes, who is aboard, and the most wind each will sail in make one answer: do we sail?                                           | in Blank: `bun run blank:in <door> examples/assemblies/harbour` |
| **[The dungeon](examples/assemblies/dungeon)** | **People and an AI agent at one table.** Each person is a hero who sees as far as their light; the agent is the master, moves the monsters and tells the tale                             | in Blank: `bun run blank:in <door> examples/assemblies/dungeon` |

Each prints an address. Open it, and you are the first member. For the two that run in Blank, `<door>` is the second address
that Blank prints. [More to look at](examples/README.md).

## Who builds it

Peter directs CatBoat, and says when it is released. Claude and Gemini write it, and they and Codex review it. The
[changelog](CHANGELOG.md) says what each version changes. It is [MIT licensed](LICENSE), copyright blueshed.co.uk Ltd.

## If you write code, or you are an agent

Start at [CLAUDE.md](CLAUDE.md), which leads to the guide, the specification and the skills. An app can also be written in
code, in SQL and JavaScript, instead of being grown from Blank.

> An AI can already build you a web app in five minutes — and leave you with a repo, a deploy pipeline, and a cloud
> stack to babysit forever. Starting from `blank`, CatBoat gives AI a small, safe, live canvas where a group can grow
> an app while using it, try every change on real data before approving it, let agents use the app under the same SQL
> rules, and keep the entire thing — code and data — in one store they own: a SQLite file, or a PostgreSQL database.
