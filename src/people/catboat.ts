// `catboat()`, which an app starts with: the runtime loop on the app's store, with people in it. They come in by sign-in links; or,
// given a `provider`, by signing in with an account.
export { type PatchOp } from "../core/patch.ts";
export { No, Unchanged, type Write } from "../core/write.ts";
import { Database } from "bun:sqlite";

import type { Told } from "../core/compare.ts";
import { loop } from "../core/loop.ts";
import type { DocStore } from "../core/store.ts";
import { usesAccounts } from "../sqlite/accounts.ts";
import { sqliteDocStore } from "../sqlite/sqlite.ts";
import { byLinks, hostName, USES_ACCOUNTS } from "./links.ts";
import { byProvider, type Provider } from "./provider.ts";

export { here, secure } from "../core/routes.ts";
export type { Hearer } from "../core/socket.ts";
export { OPEN } from "../core/socket.ts";
export type { Socket } from "../core/auth.ts";
export { ANYONE, type Around, both, type Recorded, viewOf, type Who } from "../core/store.ts";
export { USES_ACCOUNTS };
export type { Provider, Told };

export type Catboat = ReturnType<typeof catboat>;

export type CatboatOptions = {
  /** Whether a guest page takes a link in its address, `?link=…`. If this isn't given, `GUEST_LINKS` says: yes, unless it is `0`. */
  guestLinks?: boolean;
  /** Whether a file in a doc of `anyone`'s is given without a link. If this isn't given, `PUBLIC_FILES` says: yes, unless it is `0`. */
  publicFiles?: boolean;
  /** The host name that links carry when a page copies one or shows its QR code, where it isn't the page's own: this machine's
   * name on the network, for a page opened at `localhost`. A name alone, with no `http://` and no port. If this isn't given,
   * `LINK_HOST` says. */
  linkHost?: string;
  /** Whether the server can't answer just now. Its routes then say `503`, and its pages are closed and come back later. */
  unavailable?: () => boolean;
};

const envFlag = (name: string) => !["0", "false"].includes(process.env[name]?.trim().toLowerCase() ?? "");

/** Refuse to start without a sign-in on a store whose people sign in with accounts, as a link alone would then let them in. */
export function refuseLinkModeOnAccountStore(db: Database, hasProvider: boolean) {
  if (!hasProvider && usesAccounts(db)) throw new Error(USES_ACCOUNTS);
}

/** The server's side of an app: `routes`, `page` and `websocket` for `Bun.serve`, and calls to read and write docs from code.
 *
 * With a `secret`, links are encrypted in the store. It is the one given to `members(db, sql, { secret })`. A `provider` signs
 * people in with accounts, in place of links. `relay` is told of every change in place of the pages, as an assembly's preview is
 * (`LoopOptions` says what it may not wait for). */
export function catboat(
  source: Database | DocStore,
  secret?: string,
  provider?: Provider,
  relay?: (change: Told) => void | Promise<void>,
  options: CatboatOptions = {},
) {
  const guests = options.guestLinks ?? envFlag("GUEST_LINKS");
  return loop(source instanceof Database ? sqliteDocStore(source, { secret }) : source, {
    auth: provider ? byProvider(provider, guests) : byLinks(guests),
    relay,
    unavailable: options.unavailable,
    publicFiles: options.publicFiles ?? envFlag("PUBLIC_FILES"),
    linkHost: hostName(options.linkHost),
  });
}
