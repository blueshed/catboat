// catboat as an app takes it (`catboat`): the runtime loop on its store, and who comes in to it: by sign-in links, or, given a
// `provider`, by the sessions of people who sign in with accounts.
export { type PatchOp } from "../../store/patch.ts";
export { No, Unchanged, type Write } from "../../store/write.ts";
import { Database } from "bun:sqlite";

import { loop } from "../../runtime/loop.ts";
import type { Told } from "../../runtime/tell/compare.ts";
import { sqliteDocStore } from "../../store/sqlite/sqlite.ts";
import { usesAccounts } from "../../store/sqlite/who/accounts.ts";
import type { DocStore } from "../../store/store.ts";
import { byLinks, USES_ACCOUNTS } from "./links/links.ts";
import { byProvider, type Provider } from "./sign-in/provider.ts";

export { here, secure } from "../../runtime/routes.ts";
export type { Hearer } from "../../runtime/socket/socket.ts";
export { OPEN } from "../../runtime/socket/socket.ts";
export type { Socket } from "../../runtime/who/auth.ts";
export { ANYONE, type Around, both, type Recorded, viewOf, type Who } from "../../store/store.ts";
export { USES_ACCOUNTS };
export type { Provider, Told };

export type Catboat = ReturnType<typeof catboat>;

export type CatboatOptions = {
  /** Whether a guest page takes a link in its address, `?link=…` (as `GUEST_LINKS` says: yes, unless `0`). */
  guestLinks?: boolean;
  /** Whether a file `anyone` may have is given without a link (as `PUBLIC_FILES` says: yes, unless `0`). */
  publicFiles?: boolean;
  /** Whether the server can't answer just now: its routes say `503`, and its sockets close to come back. */
  unavailable?: () => boolean;
};

const envFlag = (name: string) => !["0", "false"].includes(process.env[name]?.trim().toLowerCase() ?? "");

/** Stop where a store's people sign in with accounts and the server would let them in by link. */
export function refuseLinkModeOnAccountStore(db: Database, hasProvider: boolean) {
  if (!hasProvider && usesAccounts(db)) throw new Error(USES_ACCOUNTS);
}

/** The server's side of an app: `routes`, `page` and `websocket` for `Bun.serve`, and reading and writing docs from code.
 * With a `secret`, links are kept sealed; `members(db, sql, { secret })` has said it already. A `provider` signs people
 * in in place of links. `relay` is given every change in place of the pages (an assembly's preview). */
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
  });
}
