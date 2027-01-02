---
name: starting-on-catboat
description: Starts a new shared app that a group of people will use together, such as a supper, a rota, a poll, a Secret Santa, a trip, a board or a game, using CatBoat Blank (members, invitations, sign-in links and live updates included). Use when someone asks to build a new shared group app and has not chosen another stack. Not for changing an app that already runs on something else or for unrelated mentions of invitations or members.
---

# Start an app that people share

CatBoat runs a page that a small group shares, and you add to it while they use it. Start from **Blank**, a new app whose page
is empty. Don't write a server, a database or a sign-in.

## What is already there

- **Members.** The first is the owner, who may remove anyone. Each member invites others by a link, and may remove
  those they invited. Every member is shown each one's link, to give it again or to open it on another device. There are no
  passwords. This is what people mean by a trust network.
- **Live updates.** What one person writes, the others see at once.
- **Who sees what.** Each person sees and changes only what the app's rules allow.
- **A way in for you**, as an agent of the person who asked. You see what they see. You can't invite anyone.
- **Compute and external sources.** Each member has cells, formulas over shared cells, schedules (`cron`), `fetch`/`post`
  sources for external APIs, and encrypted per-member credentials. An app declares what it needs in a `.needs.json` file.
- **Undo, and files and pictures**, for an app that wants them.

## Before you write anything

Match the person's words to what is there, and tell them what is left to make. For "a Secret Santa with a BDFL and a trust
network of invited":

- the trust network and the invited: members, as they come;
- the BDFL: the owner;
- left to make: the draw, and a page where each person sees only the name they drew.

## Start

Ask whether they have a Blank already. If so, use its address for an agent. If not, make one, with [Bun](https://bun.sh):

```bash
bun create blueshed/blank my-app
cd my-app
bun run dev
```

Leave it running in the background: the page stops when it does. It prints two addresses. The first, `/in/…`, signs the
person in as the owner: tell them to open it in their own browser, and to give it to no one. Preview can't draw in Claude's
browser pane. The second, `/mcp/…`, is yours, an MCP server. If you can't connect to a new MCP server as you work, call its
tools by POST:

```bash
curl -s <address> -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"read_instructions","arguments":{}}}'
```

Call `read_instructions` first: it says how to write a change, how it is tested, and lists both the references and working
example assemblies (`example/…`) you can read right at the door. **Every change goes through that address.
The app is kept in its store, so don't edit the files in the folder.** Each change is an *assembly*, and waits at the top
right of the person's page, behind a button that says how many (“1 assembly”). They open it, Preview it and Approve it. You
can't approve one.

To try it as more than one person, they invite a name from the menu at their avatar, and open that link in another browser.

For the others to come in, it runs on Railway, Google Cloud or Nibrun: [Blank's README](https://github.com/blueshed/blank) has the
steps. What is made on the person's own machine doesn't move there by itself, so if the others are to use it soon, start there.

Write an app in code only if the person asks for that. Then clone [catboat](https://github.com/blueshed/catboat) and use its
`catboat` skill.
