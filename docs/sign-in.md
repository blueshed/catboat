# Signing in

**Plan for [deferred item 196](deferred.md#l-signing-in-196).** CatBoat 0.3.12 signs members in by
[link](guide.md#a-link-is-who-you-are). It does not implement the account mode described here.
Setting `AUTH=accounts` on that release still leaves links in use.

**What is built since** (todo 207): a sign-in proves whose account someone has, and catboat binds it to a member
when their invitation is opened, and keeps each browser's session in the store, where ending it voids its cookie
([the guide](guide.md#a-link-is-who-you-are)). That is enough for family and friends. What follows for a council
(accounts of catboat's own, a second factor, mail, and a separate sign-in file) waits until a council needs it. It is catboat's to build, beneath the
same sign-ins: none of them changes.

## One setting chooses how members sign in

Links remain the default for new apps and for apps already using them. They need no email service.
To use accounts, configure mail once and set `AUTH=accounts` in `.env`. Both modes keep membership by invitation.

| `.env`                       | Invitation                                       | Each sign-in                                                    |
| ---------------------------- | ------------------------------------------------ | --------------------------------------------------------------- |
| `AUTH` unset or `AUTH=links` | Invite by name and pass on a personal link       | Open the link                                                   |
| `AUTH=accounts`              | Invite by email and send a single-use invitation | Enter email and password, then a code from an authenticator app |

With `AUTH=accounts`, the app has its own accounts. Every person uses two-factor authentication (2FA), including
the first member.
An email gets someone started or lets them reset a password. The authenticator supplies the second factor.

The same member keeps the same `who`. The app's queries, triggers, components and live updates still work with that
`who`. CatBoat supplies the sign-in pages and changes how the members panel invites people and shows who's in.
An app with its own invitation controls will need to use the new flow.

## Starting with accounts

Proposed settings for an app served over HTTPS, using Amazon Simple Email Service (SES) for mail.

```dotenv
AUTH=accounts
ROOT_EMAIL=owner@example.org
APP_URL=https://desk.example.org
MAIL=ses
MAIL_FROM=catboat@example.org
AWS_REGION=eu-west-1
```

- `ROOT_EMAIL` is where the first invitation goes, for member 1. Once that account is set up, changing the setting
  cannot transfer it to somebody else. `ROOT_TOKEN` gives nobody access in this mode.
- `APP_URL` is the app's public address. CatBoat builds invitation and reset links from it, independently of the
  request that asked for them.
- `MAIL` selects the mail service. Use the sender address and region already set up for the deployment.
  Supply the AWS credentials and the keys for the sign-in file as deployment secrets. Keep them out of the
  app's store, its assemblies and the template.
- An unknown `AUTH` value stops startup. With accounts selected, missing settings or secrets stop startup with the
  names of the missing settings. A mail delivery failure leaves the invitation pending. Neither case enables links.

## Moving an existing app to accounts

A list shared with Pat must still be shared with Pat after the change. A display name or an old login link is
insufficient evidence of which email address belongs to Pat.

1. Back up the store. On the first start with `AUTH=accounts`, check the configuration before changing the store.
   Keep every member's id, name, inviter, roles, ownership and data. Record the move to accounts durably and pair
   the store with its separate sign-in file before serving requests.
2. Retire member links, old cookies and agent links. Neither `/in/…` nor `?link=…` admits a member.
   The first member enrols through the invitation sent to `ROOT_EMAIL`.
3. The first member checks each existing person's address and sends an invitation **for that member**. Until they
   enrol, their work stays theirs and they cannot sign in. A fresh invitation for a new person creates a new member.
4. A restart resumes unfinished enrolments. Once the store uses accounts, a missing `AUTH`, `AUTH=links`, a
   missing or mismatched sign-in file, or a partial migration must never restore link access. Stop with a clear
   explanation if the pair cannot be safely resumed. Back up and restore the two files together.

The record of the change must survive loss of either file and be protected from editable app SQL. How to recover
from an interrupted change is one of the decisions below.

## Inviting and signing in

1. **Invite.** A person allowed to invite gives a name and email address. CatBoat sends a short-lived invitation
   tied to that member and address. The inviter can see whether it was accepted and can withdraw or resend it.
   Resending retires the previous invitation. Nobody can copy another member's way in from the members panel.
2. **Enrol.** The recipient follows the invitation, chooses a password, scans a QR code with their authenticator
   and enters its six-digit code. On success CatBoat consumes the invitation and activates the account together.
   It shows single-use recovery codes once, for the person to keep separately. An email preview consumes nothing.
3. **Sign in.** At `/sign-in`, check the email and password, then a time-based one-time password
   ([TOTP](https://www.rfc-editor.org/rfc/rfc6238)). A challenge partway through sign-in gives access to no doc,
   socket or file. Limit attempts and accept a code only once in its allowed time window, including concurrent
   requests. [NIST on authenticators](https://pages.nist.gov/800-63-4/sp800-63b/authenticators/).
4. **Forgotten password.** Give the same response whether the address is known or not. Send a short-lived, single-use
   reset link to the verified address. A successful reset ends existing sessions and leaves 2FA in place. The person
   signs in again. [OWASP on password resets](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html).
5. **Lost authenticator.** With the password and one unused recovery code, the member can enrol a replacement.
   Invalidate the old authenticator, recovery codes and sessions, issue fresh recovery codes and notify the member.
   Email alone cannot remove 2FA. [OWASP on recovery](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html).

CatBoat serves these pages without the app's scripts. Passwords, authenticator secrets, codes and single-use
links stay out of docs, the door, the trail and logs.

## Sending email

Mail is an optional service of the server. Accounts are its first use. Setting up mail alone leaves sign-in by
links unchanged. The first sender uses the [SES v2 SendEmail API](https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html)
over HTTPS. This works on deployments where [Railway restricts SMTP](https://docs.railway.com/networking/outbound-networking).
Keep the sender replaceable and the library free of runtime dependencies.

For a Blueshed deployment, `catboat@blueshed.co.uk` is a possible sender. Check the domain's
[verification in that region](https://docs.aws.amazon.com/ses/latest/dg/regions.html) and the account's
[production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html) there.
Grant [permission to send from the chosen address](https://docs.aws.amazon.com/ses/latest/dg/control-user-access.html).
Each independent deployment supplies its own sender and permission. The blank template carries neither.

Use the [outbox](deferred.md#addendum-12-dec-2026-external-side-effects-and-background-work-todo-25) in the private
sign-in file. Record the request for mail in the transaction that creates it. After commit, the server sends it,
records the outcome and retries temporary failures with a limit. Keep the purpose and invitation or reset id in
the queue. Generate the single-use token at dispatch, retain only its hash and retire superseded tokens. Skip
withdrawn, used or expired requests. Limit how often one person or address can be sent mail.

Only CatBoat sends account mail. The server chooses the sender, recipient and wording from the account operation.
An agent or assembly gets no general permission to send email. A trial or preview sends nothing. Reminders and
other app correspondence would need a separate decision about who can send what and to whom.

## What the server keeps apart

### Who comes in

`catboat()` takes a sign-in provider. Its default looks up links as it does today. `app()` and `blank()` select the
provider at startup. The provider checks a browser session or an agent's authority and gives CatBoat a `who` or
a refusal. It can also end a session and say when the person last completed both factors. Only the `who` goes
on to the [query](spec.md#2-the-query).

Check admission on the filled page, on opening a socket, at each message, before publishing (including delayed
updates), at the door and on file requests. Ending a session closes its sockets and ends its file passes, even
when nobody writes. Two sessions for the same `who` can end independently.

An app's own guest link, such as a customer's order, can identify only a guest. In accounts mode the server must
keep members' and agents' identities reserved even if an assembly replaces the `link` or `asks` view. A deployment
must be able to turn off guest links and public files independently of what a view says.

### The sign-in file

The app's SQL can change its views and read its tables. In trials on an in-memory store, an approved assembly
could disclose a member's link or change whose it was. Sessions kept in the same store would face the same risk.
Keep accounts in a separate SQLite file on a connection only the server uses. An assembly, its trial and its
preview have no access to it. The restriction on assembly SQL reaching other files is already in place (todo 197).

| Record              | What the sign-in file holds                                                              |
| ------------------- | ---------------------------------------------------------------------------------------- |
| Account             | Stable member binding, verified email address, salted password hash and account status   |
| Second factor       | Encrypted TOTP secret, last accepted time step and hashes of unused recovery codes       |
| Invitation or reset | Purpose, intended account, address, token hash, expiry and whether consumed or withdrawn |
| Session             | Hash of a random cookie, member, time of full sign-in, last activity and expiry          |
| Agent               | Hash of a key, the agent's own `who`, member, permitted work and expiry                  |
| Mail                | Pending requests and delivery outcomes                                                   |
| Sign-in history     | When someone signed in, was refused, signed out, recovered access or was removed         |

Use [Bun's password functions](https://bun.com/docs/runtime/hashing) with
[Argon2id](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). The server needs to
recover the TOTP secret to check a code. Protect it with a key held outside both files. Give each record a
message authentication code made with a separate key unavailable to app SQL, independent of `LINK_KEY`. Reject
records with a missing or invalid code. This check alone cannot detect the return of an older, valid record.

### Sessions and agents

A session starts only after both factors succeed. Its opaque cookie is `Secure`, `HttpOnly` and `SameSite=Lax`,
with a `__Host-` name, path `/` and no domain. Enforce an overall and an idle time limit on the server.
Receiving live updates does not keep a person signed in. `POST /out` ends that session across its tabs.
Removing a member ends **all** their sessions and delegated access immediately. Reusing a member id must never
revive an old account. [NIST on sessions](https://pages.nist.gov/800-63-4/sp800-63b/session/).

Before a person approves an assembly, invites or removes a member, or issues an agent key, the server checks
how recently that session completed both factors. Ask again if too long has passed. An approval still names the
exact version the person saw.

An agent has its own `who` and a revocable, expiring key shown once and sent in the `Authorization` header.
`WRITER_TOKEN` and `/mcp/<link>` remain for apps using links. In accounts mode the deployment can disable agents
or limit their work. An agent cannot sign in as a person, manage members or approve an assembly.

## Later, an organisation's own accounts

An organisation may require its own identity provider. A future provider could use OpenID Connect, with Microsoft
Entra as the first example. The deployment selects it in place of local accounts. It must have no fallback to a
local password or a personal link.

- Use the [authorisation code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow)
  with PKCE, `state` and `nonce`. Validate the signature, issuer, audience, expiry, nonce and permitted tenant
  before creating a local session. Bind the account by [issuer and subject](https://openid.net/specs/openid-connect-core-1_0.html#ClaimStability)
  or [Entra tenant and object id](https://learn.microsoft.com/en-us/entra/identity-platform/claims-validation).
  An email match alone never transfers membership.
- Agree with the organisation which policy requires a second factor and how to demonstrate it. An Entra
  [authentication context](https://learn.microsoft.com/en-us/entra/identity-platform/developer-guide-conditional-access-authentication-context)
  can be issued even when no policy protects it. Check the policy as well as the claim. For a fresh sign-in,
  request and check the [authentication time](https://openid.net/specs/openid-connect-core-1_0.html#AuthRequest).
- Agree how quickly CatBoat must learn of a disabled account and test that bound. The organisation
  [cannot directly revoke CatBoat's session](https://learn.microsoft.com/en-us/entra/identity/users/users-revoke-access).
  As soon as CatBoat learns of the removal it ends access locally. Until then a session could remain open.
- Test against a stand-in provider and then a real tenant. How the organisation authorises an agent through the
  door, including support for MCP OAuth, remains a separate decision.

## What signing in leaves to the app

The app still decides what members see and change. An approved assembly can change those rules and run code in
every member's page. [Trials and previews have limits](deferred.md#g-assemblies-and-the-code-a-store-keeps-todos-44-46-52-60-71-82-105-106).
Before keeping sensitive records, decide who may propose, try and approve changes, what an agent may read and
whether the deployment needs to prevent live changes altogether.

Also check who can see the members list, which files are public or cached, and how the store and its backups
are protected. Sealing links leaves the app's rows readable in the file. The [trail](guide.md#the-audit-trail)
is optional in blank and records writes. An organisation that needs a record of reads needs more.

## Implementation and checks

Each step keeps the existing apps working by links and passes `bun run verify`. Try the pages on a phone and
at a desk. These are acceptance tests for the plan.

1. **Provider.** Run the existing suite with `AUTH` unset and with `AUTH=links`. Neither needs mail. Use a
   stand-in provider to check the same member sees the same app data and has the same business rules.
   Check an unknown mode or incomplete account configuration stops startup.
2. **Accounts and mail.** Use a test clock and a local mail sender. Prove invitations and resets expire, work
   once and cannot be interchanged. Test retries, restarts, throttling and withdrawal. Verify that a rollback,
   trial or preview sends nothing. Check SES separately with a verified test sender and recipient.
3. **Two factors.** Check enrolment, sign-in, reset and replacement. A password alone, a repeated code and
   a used recovery code each fail. A password reset cannot clear the second factor.
4. **Upgrade.** Move a copy of an existing store, interrupt and resume it, then restore a backup. Check ids,
   roles, shares and data. Old links and cookies stay retired. Missing settings, mismatched files and edited
   app views never grant access. Reject a sign-in record whose authentication code fails. No sign-in secret
   appears in an app doc, trial, log or trail.
5. **Ending access.** Exercise separate sessions, several tabs, idle expiry, delayed updates, files and the
   door. Verify removal stops further delivery. Require a fresh sign-in for an old session approving a change.
   An agent can never approve.
6. **Independent review.** Before using real cases, have a human security tester independent of the authors
   review the implementation and the deployment's remaining limits.

## Decisions before implementation

- How should the deployment protect the store's choice of sign-in and recover a partly moved or restored pair
  of files? Include key rotation and recovery when the first invitation cannot be delivered.
- How does a member, including the first, prove their identity after losing both authenticator and recovery codes?
- What lifetimes should apply? The initial proposal is eight hours overall, 30 minutes idle and a fresh sign-in
  within ten minutes for sensitive actions. Set invitation, reset and agent key lifetimes separately.
- Which guest, public file and agent permissions should a new deployment with accounts offer? Which actions
  need a protected audit record?

---

# Addendum (17 Dec 2026): a review of this plan

By Claude, of the plan above, against the code at 0.3.12 (`8504949`) and the plan it replaces
(`git show 8504949:docs/sign-in.md`). Nothing above is changed. What was run is marked _tried_; the rest was read in
the code or on the pages linked. None of it is built.

## Whose accounts: Google's and Microsoft's

Two uses are wanted: a person signing in with their own Google account, and a council whose staff have Microsoft
accounts. Both providers speak OpenID Connect, so what the plan calls "Later, an organisation's own accounts" comes
first, and covers both. CatBoat then needs no accounts of its own.

| Not needed now                                    | Because                                                                    |
| ------------------------------------------------- | -------------------------------------------------------------------------- |
| Passwords, authenticator codes and recovery codes | The provider checks who it is, and helps someone who has lost their way in |
| Email: SES, its queue, resets                     | Whoever invites passes the invitation on, as they do a link today          |
| Moving an existing app                            | Accounts are chosen for a new store, until an app that has links needs to  |

If people with neither kind of account are ever to come in, weigh passkeys before passwords and codes. The NIST guidance
cited above asks for a way in that a false page can't catch, at
[its second level](https://pages.nist.gov/800-63-4/sp800-63b.html), and says a one-time code isn't one.

## How it could work

`AUTH` names one provider for a deployment: `links` (the default), `google` or `microsoft`. The council's app and a
family's are separate deployments, each with its own store, so neither provider lets anyone into the other.

1. **Invite.** A member invites by name, with whatever else the app asks (a role in the café), and passes on an
   invitation that opens once and ends in a few days.
2. **Sign in.** Whoever opens it signs in with the provider, and that account is the member's from then on. Whoever
   invited them is shown which account took it, in case it was passed to someone else.
3. **After that** they go to `/sign-in`. An account nobody invited is refused, though the provider knows it.
4. **The first member's invitation** is made by a command on the server, whose operator already has the store. It is also
   the way back for a first member who has lost their account.

The session, the sign-in file, the ending of access and agents' keys are as the plan says. Its account record holds the
provider's id for the person, in place of an address and a password.

|                             | Google                                                                                                                                                     | Microsoft                                                                                                                                                                              |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who someone is              | `sub`, and [not the email address](https://developers.google.com/identity/openid-connect/openid-connect)                                                   | `tid` and `oid` together, and [not the email address](https://learn.microsoft.com/en-us/entra/identity-platform/claims-validation)                                                     |
| Who may try                 | Anyone with an account, so the invitation is what keeps others out                                                                                         | Only the council's tenant, which the deployment names                                                                                                                                  |
| The second factor           | The person's own choice. `amr` can say one was used, if it is enabled for the app and asked for                                                            | The council's policy, [set for each app](https://learn.microsoft.com/en-us/entra/identity/conditional-access/overview), with a P1 licence                                              |
| Asked again before approval | `login` [isn't among the prompts it lists](https://developers.google.com/identity/openid-connect/reference). `auth_time` can say when they last did        | [`prompt=login`](https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc) makes them                                                                               |
| Set up by                   | The app's owner. Asking only for name, email address and profile, it has [no list of test users to keep](https://support.google.com/cloud/answer/15549945) | The app's owner, and perhaps the council: it [can require its administrator's consent](https://learn.microsoft.com/en-us/entra/identity-platform/howto-convert-app-to-be-multi-tenant) |

**The council is asked before anything is built for it.** Its IT team says whether the app may be used, whether an
administrator must approve it, and how a second factor is required. If the app is to keep anything about residents or
staff, whoever answers for the council's data says whether it may and on what terms. The independent review comes before
that too.

## What the plan adds, and should keep

- **One setting, with links as the default.** An unknown value stops the start, and nothing falls back to links.
- **Nobody can copy another member's way in.** Today whoever invites someone can read that person's link for as long as it
  lasts. An invitation opens once, and shows who took it.
- **A member's id can come back.** _Tried:_ member 2 was removed, and the next person invited was member 2. The earlier
  plan tied a session to the id alone, so an old session could have come in as the new person. It needs a means: one is a
  random word kept on the member and beside the account, both of which must match.
- **Live updates don't count as being there**, so a page left open still reaches its idle limit.

## What it still has to say

- **Agents.** `asks` finds an agent by its row in `member_link` (`src/members.sql`). _Tried:_ with that row gone, `asks`
  no longer knows the agent. If its key is kept only in the sign-in file, the store still needs a row that names it. No
  step of the plan builds agents' keys.
- **What an invitation writes.** The `invite` trigger keeps every field sent in `member.said`. _Tried:_ an `email` sent
  that way is kept in the store, where an assembly's SQL can read it; and the café refuses an invitation with no role. So
  the name and the app's own fields are sent, and nothing about the account: that is learned when the person signs in, and
  kept in the sign-in file.
- **Two files, two transactions.** An invitation makes a member in the store and a record in the sign-in file. Say which
  is written first, and what a start does with one that has no other half.
- **Links made at a start.** _Tried:_ with every link deleted, the next start made one for each member (`src/members.ts`).
  With accounts it must make none, and show none.
- **`AUTH` lost by accident.** Leaving `ROOT_TOKEN` unset isn't enough to stop a start by links. _Tried:_ it stops only with
  `NODE_ENV=production`; without, the app starts and `foo` is the first member's link (`src/app.ts`). So the store records
  that it uses accounts, when it first does, and a start by links refuses it. An approved assembly's SQL could take that
  record away: it guards against an accident, and not against whoever approves.
- **Smaller things.** `catboat@blueshed.co.uk` belongs to one deployment, and not in the library's docs. The security
  tester is named before the sign-in is built, as the earlier plan had it.

## Suggested order

1. The provider function alone, with links as its default. No app changes.
2. The choice: `AUTH`, `app()` given a provider, and the store's record that it uses accounts. Members have no links
   there. A session has a cookie of its own, and is never taken from an address.
3. The sign-in file, sessions and ending access, against a stand-in provider that the tests run. A session is tied to the
   member, and not only to their id.
4. Invitations, and the first member's by a command on the server.
5. Google, for a new store, tried on a phone and at a desk.
6. Agents' keys, and a fresh sign-in before an approval.
7. Microsoft, against a tenant of our own; then the council's, once it has agreed.
8. The independent review, before any real case goes in.
