# Signing in: a plan

For an app whose people don't all know each other, and whose store says things about somebody who could be harmed by
them. It is a plan: none of it is built, and [deferred.md](deferred.md) (196) says when it is. Where it says what
catboat does today, that was read in the code, or tried on stores made for it, on 16 Dec 2026, at 0.3.11.

## What it is for

Today a link is who you are ([the guide](guide.md#a-link-is-who-you-are)). Whoever has it is in, until it is replaced.
That is right for a family or a small team. With this plan an app may instead be started so that a person:

- signs in with an account their organisation already keeps, with its second factor;
- is in for hours, not for a year;
- can be shut out at once, by the app or by their organisation.

An app that doesn't ask for it goes on as it is, by links. A store is one or the other.

## What stands already

- **Only the who goes further in.** Queries, triggers, the delta and the publish are given a who, and never hear how
  they came in. None of them changes.
- **A link is asked at every message and before every publish.** So whatever takes its place is checked as often, and one
  taken away shuts its page before it is told anything more.
- **The trail** (`catboat/trail`) says who wrote what, and by which hand.

## Why a session isn't a row in the store

The short way is a `session` table, said by the app's own `link` view. It works: tried, a session came in as its
member, one past its end opened nothing, and one deleted opened nothing. It isn't enough, because an app's SQL can say who
someone is. On a blank in memory, two assemblies were written, tried and approved:

- one whose view says `unseal(token)`, which showed the first member's own link to every member;
- one that makes the `link` view again with a row of its own, after which a word it made up came in as the first member.

Among people who trust each other that is the approver's to notice. Here it would be a way in with no second factor.
So **who someone is is kept apart from the app's SQL**, in two ways at once:

- in a file of its own, which the server opens on a connection of its own;
- with a mark on each row, made from a secret that SQL is never given. A row without its right mark opens nothing. The
  mark isn't made with `LINK_KEY`, since an app's SQL may call `seal`.

A file of its own isn't enough alone. Until todo 197 an assembly's SQL could reach another SQLite file whose path it
knew, and could while it was only being tried. It is refused now. The mark is there should another way be found: with it
a row can't be made up or given to someone else, though one could still be taken away, or an old one put back.

## The design

### 1. Who comes in is a function's to say

`catboat()` takes one thing more: what answers whose a browser's cookie is. Left out, it is what it is today, the `link`
view. The calls that ask are few: the filled page, the socket as it opens, each message, each publish, and a file.

Where it is given, the `link` view may still say an app's own guests (a customer's link), and nothing else: a row of it
for a member, or a member's agent, opens nothing. Which who is a member's is read from the `member` and `member_link` tables,
not from a view such as `asks`, which an approved assembly could make again as it can `link`.
What opens as a guest is still the app's SQL to say.

### 2. The sign-in file

| Table     | Holds                                                                                             |
| --------- | ------------------------------------------------------------------------------------------------- |
| `account` | a member's id, and the account that is theirs: its issuer, tenant and object id. One member each  |
| `session` | the hash of a cookie, the member, when they signed in, when they were last here, and when it ends |
| `invited` | the hash of an invitation, the member it is for, and when it ends. It opens once                  |
| `agent`   | the hash of an agent's key, the member it works for, its name, and when it ends                   |
| `sign_in` | each sign-in, refusal, sign-out and removal, with its moment. Never a cookie, a key or a token    |

Everything that opens something is random, and only its hash is kept, so nothing read from the file opens anything. A
session also needs its member still to be in the store, so removing a member ends theirs.

### 3. The way in

1. `/sign-in` sends the browser to the provider (OpenID Connect, the authorization code flow, with PKCE, `state` and
   `nonce`).
2. The provider sends it back. The server changes the code for an ID token, which is a JWT, and checks its signature,
   `iss`, `aud`, `exp`, `nonce` and tenant.
3. The account is found by tenant and object id (`tid` and `oid`). It is never found by an email address: Microsoft says
   not to use one for authorization, as it can be changed and isn't unique.
4. A session is made, and its cookie set: `HttpOnly`, `Secure`, `SameSite=Lax`, named `__Host-…`, with no year on it.

**The JWT is used once, at the door, and not kept.** A JWT shown at each request would stay good until it ended, whoever
had been removed. A session is asked of the file each time, as a link is now.

Bun's `fetch` and `crypto.subtle` should do all of this with no dependency added. That isn't tried: step 3 begins with it.

### 4. The second factor

It is the organisation's, by its own policy. catboat keeps no codes, sends no texts and recovers no lost phones.

**A token may not say that a second factor was used.** Microsoft's list of what an ID token says doesn't include it. There
are two ways to know:

- **Agreed:** the organisation says in writing that its policy asks for one for this app. Nothing checks it.
- **Shown:** the app asks for an authentication context, and refuses a token whose `acrs` doesn't say it. The
  organisation sets that up, and it needs their Entra ID P1 licence.

### 5. Inviting, and the first member

- An invitation opens once, for a few days. Whoever opens it signs in, and that account is the member's from then on.
- Only accounts of the tenants the app was started with are let in, invitation or not.
- Whoever invited them is shown the account that took it, in case it was passed on.
- Nobody is shown a link for anyone else. (Today whoever invites someone can read that person's link, and come in as them.)
- The first member is said at the start by their account's tenant and object id, in place of `ROOT_TOKEN`. Those aren't
  secrets: knowing them opens nothing. Changed, they are also the way back in for an owner who has lost their account.

### 6. Asked again, for what matters most

Approving an assembly, inviting or removing a member, and making an agent's key ask for a sign-in within the last ten
minutes (`prompt=login`). A trigger knows a who, and not how long ago they signed in. So this is the server's: `s.hear`
is given each page's message, and its socket, before catboat does anything with it. Whether the token shows
that they were asked again is to be found out.

### 7. Ending

- A session ends some hours after it began, and sooner if nobody is there.
- `/out` ends the session itself, not only the browser's cookie, so every tab of it is shut (20 in deferred.md).
- When one ends by the clock, its pages are shut then, and not at the next write.
- An organisation that closes someone's account stops their next sign-in. A session they have already lasts until its
  end, which is the reason to keep it short.

### 8. Agents

An agent can't use a second factor. Today its link is in an address (`/mcp/<link>`), may have no end, and lets it do what
its member may.

- **First:** a key in the sign-in file, always with an end, sent in the `Authorization` header and not in the address. It
  is shown once. Blank's `WRITER_TOKEN`, which has no end, isn't taken.
- **Later:** what MCP's specification of 28 July 2026 asks: the door is an OAuth resource server, and the person signs in
  when they connect their agent. The door speaks MCP 2025-06-18 and older, so it is brought forward first. Whether
  Microsoft's accounts can serve agents' clients directly is to be found out.

`asks` already tells the app's SQL which who is an agent, so an app can show an agent less than its member.

## What it doesn't mend

Signing in says who someone is. What they may see is the app's, and these matter as much where people don't trust each
other:

- **An approved assembly still decides who sees what**, and its web components run in every member's page. The approver
  reads the SQL, or nobody does. The trial could say which of an assembly's views are new, and which read more than they
  did.
- **Trying another's draft runs it as you** (44), and a draft on the copy can learn a bit of any row (105).
- **A file's name is a key to it** for whoever once saw it (41), and a file said to `anyone` needs no sign-in.
- **Everyone sees who's in**, unless the app says its own `doc_members`.
- **The trail is off in blank** unless `TRAIL=1`, where it keeps 1,000 writes or 90 days. It never says who read what.
- **The store isn't encrypted.** Its links can be sealed, but its rows can't. Whoever has a copy of the file can read it.

Each number is [deferred.md](deferred.md)'s, kept there as a limit. Each is decided before real cases go in.

## The steps

Each leaves an app that comes in by links as it was, and passes the gate by itself.

1. **An assembly's SQL is held to its store**, when it is tried and when it is approved. Done (todo 197), as every app
   on blank needed it, by links or not.
2. **The function.** `catboat()` takes what says whose a cookie is, with today's way as its default. Nothing else changes.
3. **The file and the way in**, against a stand-in provider that the tests run, then one real Microsoft tenant.
4. **Invitations, the first member, and ending**, and `blank()` takes it, as it takes `max`.
5. **Agents' keys**, and the sign-in asked again.
6. **What it doesn't mend**, one at a time: built, or kept as it is in writing.
7. **A review by a security tester who isn't an agent**, and has written none of it. Real cases go in after that, and
   not before.

## How it is known to work

Each is a test, and those about a page are tried in a browser too:

- a token with the wrong signature, issuer, audience, nonce or tenant, or past its end, opens nothing;
- an invitation opens once, and not for an account of another tenant;
- a member removed is shut out of every page at once, and is told nothing more;
- signed out in one tab, the other tabs are shut;
- an assembly's SQL that names another file, or ends the transaction it is run in, is refused, tried or approved;
- a row in the sign-in file with no mark, or another's, opens nothing;
- both assemblies above are written and approved again, and neither lets anyone in;
- nothing read from the store or the sign-in file, sent as a cookie or a key, opens anything;
- an old `/in/<link>`, `?link=` or `ROOT_TOKEN` lets no member in;
- an assembly approved an hour after signing in asks for a sign-in first;
- every test of an app by links passes as it did.

## To be decided

| Question                                            | Suggested                                                                     |
| --------------------------------------------------- | ----------------------------------------------------------------------------- |
| Whose accounts?                                     | Microsoft's alone at first, written as OpenID Connect so another can follow   |
| How is the second factor known?                     | Shown (`acrs`), if the organisation has the licence; else agreed, in writing  |
| How long is a session?                              | Eight hours, or 30 minutes with nobody there                                  |
| What of someone with no account at an organisation? | One is made for them in a tenant of the app's owner; no password is kept here |
| May an agent see a named person's case?             | No, unless the app says so for a given agent                                  |
| Who is the security tester?                         | Named, and paid for, before step 3                                            |

## Where the outside facts are from

Read on 16 Dec 2026:

- Microsoft: [what an ID token says](https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference),
  [checking it](https://learn.microsoft.com/en-us/entra/identity-platform/claims-validation),
  [the code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow) and
  [authentication contexts](https://learn.microsoft.com/en-us/entra/identity-platform/developer-guide-conditional-access-authentication-context);
- MCP: [authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization).
