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
  ([trials and previews have limits](deferred.md#g-assemblies-and-the-code-a-store-keeps)).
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

Invitations, session limits, Google and the controls on guests' links and public files are built
([as they were planned](archive/sign-in-built.md)). What is left:

1. Separate sign-in SQLite file (unreachable by assembly SQL, backed up with the store) and `catboat/iap` signed-JWT
   sign-in.
2. Organisation hardening: fresh sign-in before sensitive actions, deployment toggle to freeze live assembly approvals,
   revocable expiring agent keys, and sign-in history alongside `TRAIL=1`.
3. `catboat/microsoft` against a stand-in and own tenant, then the organisation's once IT and data owners agree,
   followed by an independent security review before any real sensitive records go in.
