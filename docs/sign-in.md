# Signing in: what an organisation would need

A plan, not built ([deferred, L](deferred.md#l-signing-in-196)). What is built is
[signing in with an account](guide.md#signing-in-with-an-account): `AUTH` names a sign-in module, `catboat/google` is one, and any
other is written against `catboat/sign-in`.

## Whose accounts

Another service's accounts come first, so that catboat keeps no passwords, second factors or recovery codes, and sends no email.
Two more modules would serve an organisation. Neither is built.

|                 | `catboat/google` (built)                                                                                                                                                                        | `catboat/microsoft` (Entra)                                                                                                                                 | `catboat/iap` (a proxy that signs people in)                                                                       |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Who someone is  | `sub`, [not email](https://developers.google.com/identity/openid-connect/openid-connect)                                                                                                        | `tid` and `oid` together, [not email](https://learn.microsoft.com/en-us/entra/identity-platform/claims-validation)                                          | `sub` in the [signed header](https://cloud.google.com/iap/docs/signed-headers-howto) `X-Goog-IAP-JWT-Assertion`    |
| Who may try     | any invited Google account, or one Workspace domain (`GOOGLE_HD`)                                                                                                                               | the named tenant alone, by the [authorisation code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow) with PKCE      | whoever the proxy lets in, where the token's issuer is `https://cloud.google.com/iap` and its audience is this app |
| Second factor   | the person's own choice                                                                                                                                                                         | the organisation's [Conditional Access](https://learn.microsoft.com/en-us/entra/identity/conditional-access/overview) (needs a P1 licence)                  | the proxy's                                                                                                        |
| A fresh sign-in | check [`auth_time`](https://openid.net/specs/openid-connect-core-1_0.html#AuthRequest): `login` isn't among [Google's prompts](https://developers.google.com/identity/openid-connect/reference) | [`prompt=login`](https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc), and check `auth_time`                                        | the proxy's                                                                                                        |
| Set up by       | the app's owner                                                                                                                                                                                 | the owner and the organisation, which may have to [consent](https://learn.microsoft.com/en-us/entra/identity-platform/howto-convert-app-to-be-multi-tenant) | the owner of the cloud project                                                                                     |

Behind a proxy, never trust `X-Goog-Authenticated-User-Id` alone, as it isn't signed, and let nobody reach the app but through the
proxy.

If accounts of catboat's own are ever added, weigh passkeys before passwords and one-time codes:
[NIST SP 800-63B](https://pages.nist.gov/800-63-4/sp800-63b.html) asks for authenticators that resist phishing at level 2.

## For an organisation or council

None of this changes the sign-in modules, and only `who` reaches [the query](spec.md#2-the-query).

- **Accounts and sessions in a file of their own.** An assembly's SQL runs in the store, where `catboat_account` and
  `catboat_session` are. Accounts, invitations, sessions, agents' keys and the history of sign-ins would move to a second SQLite
  file, which no assembly can reach. Its records are signed with a key kept outside both files, and not `LINK_KEY`. It needs an order
  for writes that touch both files, a start that mends a half-done one, and a backup of both together.
- **A sign-in asked again** (within 10 minutes, say) before someone approves an assembly, manages members or makes an agent's key.
  And a setting that stops approvals altogether, as [a trial has limits](deferred.md#g-assemblies-and-the-code-a-store-keeps).
- **Agents' keys** that end and can be taken back, shown once, and sent in the `Authorization` header. The store keeps a row that
  names the agent, for `asks`, and the other file the key's hash. A setting turns agents off, or limits them. `/mcp/<link>` stays for
  apps where people sign in by link.
- **Agreed with IT and whoever owns the data, before it is built**: consent, the second factor, and how soon a disabled account is
  out. An organisation [can't end catboat's session itself](https://learn.microsoft.com/en-us/entra/identity/users/users-revoke-access).
- **To run it**: [the audit trail](guide.md#the-audit-trail) on, the history of sign-ins kept (and of reads, if asked), backups kept
  away from the server, and an independent review of its security, by people, before it holds real sensitive records.

## Suggested order

1. The file of its own, and `catboat/iap`.
2. A sign-in asked again, the setting that stops approvals, agents' keys, and the history of sign-ins.
3. `catboat/microsoft`, against a stand-in and a tenant of one's own, then the organisation's. Then the review.
