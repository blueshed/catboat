// Checks a write to a member's `credentials` doc before it is made: that it is theirs to make, and can be what it says.
import type { Database } from "bun:sqlite";

import { type Who } from "../../../../store/store.ts";
import { No, type Write } from "../../../../store/write.ts";
import { readCredential } from "./credential-entry.ts";
import { credentials, REFUSED } from "./credentials.ts";

/** Whose a write is, and whether an agent of theirs makes it, as the store's `asks` says. */
export type Asking = { member: number; agent: number };

/** Refuse a write that isn't the member's own, or whose credential can't be (`readCredential`). An agent of theirs may only
 * ask that one be checked (`{ check: address }`). */
export function credentialWritten(db: Database, asks: Asking | undefined, me: Who, write: Write) {
  const { kind, key, patch } = write;
  const fields = write.fields as Record<string, unknown> | null | undefined;
  if (!asks || String(me).startsWith("compute/")) throw new No("compute is a member's");
  // the checks below read the fields, and a patch has none
  if (patch != null) throw new No("a credential is changed by its fields, not by a patch");
  if (kind !== "a-credential" || fields == null) return;
  if (Object.keys(fields).join() === "check") return requireCheck(key, fields.check);
  // the checks below are of the credential kept by `key`
  if (key != null && fields.name !== undefined && fields.name !== key)
    throw new No("a credential keeps its name: forget it, and give one by the other");
  if (asks.agent) throw new No("a credential is given at your own page, never by an agent");

  const name = requireCredential(db, String(asks.member), key, fields);
  runRefusedFetches(db, asks.member, name);
}

function requireCheck(key: Write["key"], address: unknown) {
  if (key == null) throw new No("a check is asked of a credential kept, by its name");
  if (typeof address !== "string") throw new No("check is an address, as https://api.example.com/");
}

/** Hold the credential to what one may be, as the write leaves it; gives its name. */
function requireCredential(db: Database, who: string, key: Write["key"], fields: Record<string, unknown>) {
  const memberCredentials = credentials(() => db);
  const kept = memberCredentials.list(who);
  const before = key == null ? undefined : kept.find((one) => one.name === key);
  if (key != null && !before) throw new No(`no credential called ${key}`);
  // as the doc applies the write: a field given as null is taken away
  const after = Object.fromEntries(Object.entries({ ...before, ...fields }).filter(([, value]) => value != null));
  const { name = key, check: _, ...given } = after;
  if (key == null && kept.some((one) => one.name === name))
    throw new No(`there is a credential called ${String(name)}: change it`);
  try {
    const { value } = readCredential(name, given, (called) => memberCredentials.find(who, called));
    if (value === null) throw new Error(`${String(name)} can't be opened with this server's LINK_KEY: give it again`);
  } catch (e) {
    throw new No((e as Error).message);
  }
  return String(name);
}

/** Run again each fetch whose service refused the credential as it was. A post is its member's to run, as it may be charged
 * for. */
const runRefusedFetches = (db: Database, member: number, credential: string) =>
  db.run(
    `update catboat_cell set asked = asked + 1 where member = ? and path glob 'sources/*' and formula is null
       and value ->> 'kind' = 'fetch' and value ->> 'credential' = ? and instr(error, ?)`,
    [member, credential, REFUSED],
  );
