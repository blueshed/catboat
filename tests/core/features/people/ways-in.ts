// What a way in is tried with alone: a store that seals its links, and a browser's request.
import type { BunRequest } from "bun";
import type { Provider, Who } from "catboat";

import type { StoreHooks } from "../../../../src/store/store.ts";

const LINKS: Record<string, Who> = { ann: 1, "ann's agent": 1, guest: "g" };
/** A store sealing its links, where an agent's link opens only the door. */
export const says: Partial<StoreHooks> = {
  hasAccountMode: false,
  hasValidLink: true,
  seal: (link) => link && `sealed ${link}`,
  unseal: (kept) => kept?.replace("sealed ", "") ?? null,
  who: (kept, agent) => (kept.endsWith("agent") === agent ? (LINKS[kept.replace("sealed ", "")] ?? null) : null),
  guestWhose: (kept) => (kept === "sealed guest" ? "g" : null),
  ownToken: (who) => (who === 1 ? "sealed ann" : null),
  authTouched: () => true,
};

export const request = (url: string, cookies: Record<string, string> = {}, more: object = {}) =>
  Object.assign(new Request(`http://localhost${url}`, more), {
    cookies: new Bun.CookieMap(cookies),
  }) as unknown as BunRequest;

/** People signed in with accounts: whose each session is. */
export const provider = (sessions: Record<string, Who>, more: Partial<Provider> = {}): Provider => ({
  cookie: "session",
  who: (session) => sessions[session] ?? null,
  ...more,
});
