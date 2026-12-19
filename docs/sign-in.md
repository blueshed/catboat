# Signing in

**Plan for [deferred item 196](deferred.md#l-signing-in-196).** Built in 0.3.14 ([the guide](guide.md#a-link-is-who-you-are)):
`AUTH` selects a sign-in module (unset or `links` keeps personal links as the default; an unknown or invalid module stops
startup with no fallback to links). `catboat/sign-in` binds an external account to a member when their invitation opens
(`member_account`) and stores browser sessions in the store (`member_session`), closing pages on `/out`, a replaced
link, or member removal.

## Whose accounts

External providers come first so CatBoat needs no passwords, authenticator secrets, recovery codes, or email service of
its own.

|                | Google OIDC (`catboat/google`, todo 210)                                                                                                                                                             | Microsoft Entra (`catboat/microsoft`)                                                                                                                                                                                                                                                                         | Authenticating proxy (`catboat/iap`)                                                                                                                                                          |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who someone is | `sub` ([not email](https://developers.google.com/identity/openid-connect/openid-connect))                                                                                                            | `tid` and `oid` together ([not email](https://learn.microsoft.com/en-us/entra/identity-platform/claims-validation))                                                                                                                                                                                           | Verified JWT `sub` from `X-Goog-IAP-JWT-Assertion` ([Cloud IAP signed headers](https://cloud.google.com/iap/docs/signed-headers-howto))                                                       |
| Who may try    | Any invited Google account, or one Workspace domain if `GOOGLE_HD` is set (`hd` hint + required `hd` claim in verified ID token; consumer Gmail fails)                                               | Only the named tenant (authorisation code + PKCE, `state`, `nonce`, issuer/audience/expiry/nonce check; [auth code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow), [claim stability](https://openid.net/specs/openid-connect-core-1_0.html#ClaimStability))        | Callers admitted by the proxy whose JWT matches issuer `https://cloud.google.com/iap` and backend audience; never trust unsigned `X-Goog-Authenticated-User-Id` alone, and block proxy bypass |
| Second factor  | User's own choice (`amr` when enabled and requested)                                                                                                                                                 | Organisation's [Conditional Access](https://learn.microsoft.com/en-us/entra/identity/conditional-access/overview) policy (P1 licence; verify policy as well as [authentication context](https://learn.microsoft.com/en-us/entra/identity-platform/developer-guide-conditional-access-authentication-context)) | Enforced by the proxy / BeyondCorp before requests reach CatBoat                                                                                                                              |
| Fresh sign-in  | `login` is not in [Google's listed prompts](https://developers.google.com/identity/openid-connect/reference); check [`auth_time`](https://openid.net/specs/openid-connect-core-1_0.html#AuthRequest) | [`prompt=login`](https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc) and check `auth_time`                                                                                                                                                                                           | Enforced by the proxy's re-authentication policy                                                                                                                                              |
| Setup          | App owner; asking only for name, email and profile needs [no test-user list](https://support.google.com/cloud/answer/15549945)                                                                       | App owner and organisation (may require [administrator consent](https://learn.microsoft.com/en-us/entra/identity-platform/howto-convert-app-to-be-multi-tenant))                                                                                                                                              | Cloud project / load balancer owner; no OAuth client secret or redirect loop in CatBoat                                                                                                       |

Local accounts are not needed while members have Google or Microsoft accounts. If local accounts are ever added, weigh
passkeys before passwords and one-time codes ([NIST SP 800-63B](https://pages.nist.gov/800-63-4/sp800-63b.html) asks for
phishing-resistant authenticators at level 2). The earlier local-account and SES plan is kept in git at `v0.3.14`.

## Next for family and workspace groups

Todos 208 to 213 are built for small and workspace deployments:

- **Invitations and store lock-in (todo 208):** invitations expire in 7 days (including pre-existing unbound links
  when a store moves to accounts and links created at startup), open once, and show the inviter which account took
  them. `ROOT_TOKEN` does not expire while Root is unbound; rotating `ROOT_TOKEN` ends Root's sessions and clears
  Root's account binding so Root can rebind without SQL. Once bound, the members doc shows no link and startup makes
  none. Invitation writes keep only the name and app fields in `member.said`, keeping account identifiers out of
  assembly-readable SQL. Removing a lost account's binding lets a member be invited again. The store records that it
  uses accounts so a start by links refuses it even outside `NODE_ENV=production` (guarding against accidents, not an
  approver). Writing `member_account` or `member_session` calls `s.changed()` once the members doc reads them.
- **Guests and public files (todo 209):** guest links via an app's `link` view refuse member and agent identities even
  if an assembly replaces `link` or `asks`. A deployment can disable guest links and `anyone` public files independently
  of what a view says.
- **Google sign-in (todo 210):** `catboat/google` uses the authorisation code flow with PKCE, `state`, and `nonce`,
  validating signature, issuer, audience, expiry, nonce, and optional `GOOGLE_HD`, then calls
  `signedIn(req, { issuer, subject: sub })` and refuses uninvited accounts.
- **Logged-out pages, session limits, and revocation (todos 211–213):** logged-out pages redirect to `/sign-in` and closed sockets say to sign in and send the page there (todo 211, built).
  Enforce configurable overall and idle session limits on the server in hours rather than 30 days (for example 8 hours
  overall and 30 minutes idle, per [NIST on sessions](https://pages.nist.gov/800-63-4/sp800-63b/session/)), where live
  updates and automatic reconnect `open` messages do not reset idle (212). Members can view and revoke their own
  sessions (213). Removing a member ends all sessions and bindings immediately, and reusing a member id must never
  revive an old session (tie sessions to a per-member binding token, not the id alone).

## For an organisation or council

What an organisation adds sits beneath the same `SignIn` modules without changing them; only `who` reaches
[the query](spec.md#2-the-query).

- **Separate sign-in file:** move accounts, invitations, sessions, agent keys, and sign-in history out of the app store
  into a separate SQLite file unreachable by assembly SQL (todo 197). Protect records with message authentication codes
  keyed outside both files (independent of `LINK_KEY`), define explicit two-file transaction order and startup recovery
  for unmatched halves, and back up and restore both files together.
- **Fresh sign-in and freezing live assemblies:** require recent authentication (for example within 10 minutes) before
  approving an assembly, managing members, or issuing an agent key; approval still names the exact version seen.
  Support a deployment toggle to freeze live assembly approvals altogether
  ([trials and previews have limits](deferred.md#g-assemblies-and-the-code-a-store-keeps-todos-44-46-52-60-71-82-105-106)).
- **Agents:** issue revocable, expiring keys shown once in the `Authorization` header (keep a row in the store naming the
  agent for `asks`, while the key hash lives in the sign-in file). Deployments can disable or scope agents; agents cannot
  sign in as a person, manage members, or approve assemblies. `WRITER_TOKEN` and `/mcp/<link>` remain for link-mode
  apps.
- **Governance, history, and review:** agree with IT and data owners before building for an organisation on admin
  consent, second-factor policy, and how quickly a disabled account loses access (an organisation
  [cannot directly revoke CatBoat's session](https://learn.microsoft.com/en-us/entra/identity/users/users-revoke-access)).
  Run with `TRAIL=1` ([the audit trail](guide.md#the-audit-trail)), keep sign-in and revocation history (and read
  logging if required), store backups off ephemeral container storage, and complete an independent human security review
  before keeping real sensitive records.

## Suggested order

1. Invitations and store lock-in (todo 208; `/sign-in` entry built in todo 211).
2. Configurable overall and idle session limits and member session revocation (todos 212, 213).
3. `catboat/google` with optional `GOOGLE_HD` (todo 210), tested on a phone and at a desk, plus guest-link and
   public-file deployment controls (todo 209).
4. Separate sign-in SQLite file (unreachable by assembly SQL, backed up with the store) and `catboat/iap` signed-JWT
   sign-in.
5. Organisation hardening: fresh sign-in before sensitive actions, deployment toggle to freeze live assembly approvals,
   revocable expiring agent keys, and sign-in history alongside `TRAIL=1`.
6. `catboat/microsoft` against a stand-in and own tenant, then the organisation's once IT and data owners agree,
   followed by an independent security review before any real sensitive records go in.
