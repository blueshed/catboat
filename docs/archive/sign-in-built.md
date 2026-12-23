# Signing in: what was planned, and is built

The part of the [sign-in plan](../sign-in.md) for family and workspace groups, as it was planned: todos 208 to 213, all closed.
How signing in works is [the guide's](../guide.md#a-link-is-who-you-are).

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
