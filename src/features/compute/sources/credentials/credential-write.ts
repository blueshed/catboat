// A write of a credential, checked as it is given: that it can be what it says, and that it is the member's own.
import type { Database } from "bun:sqlite";

import { type Who } from "../../../../store/store.ts";
import { No, type Write } from "../../../../store/write.ts";
import { given } from "./credential-entry.ts";
import { credentials, REFUSED } from "./credentials.ts";

/** Whose a write is, and whether by an agent of theirs, as `asks` says. */
export type Asking = { member: number; agent: number };

/** Refuse a write of a credential that can't be what it says (`given`), or isn't the member's own: their agent may only ask
 * that one be checked (`check`, an address). */
export function credentialWritten(db: Database, asks: Asking | undefined, me: Who, write: Write) {
  const { kind, key, patch } = write;
  const fields = write.fields as Record<string, unknown> | null | undefined;
  if (!asks || String(me).startsWith("compute/")) throw new No("compute is a member's");
  // what is checked here is its fields, which a patch hasn't
  if (patch != null) throw new No("a credential is changed by its fields, not by a patch");
  if (kind !== "a-credential" || fields == null) return;
  if (Object.keys(fields).join() === "check") {
    if (key == null) throw new No("a check is asked of a credential kept, by its name");
    if (typeof fields.check !== "string") throw new No("check is an address, as https://api.example.com/");
    return;
  }
  // what is checked here is the one kept by that name
  if (key != null && fields.name !== undefined && fields.name !== key)
    throw new No("a credential keeps its name: forget it, and give one by the other");
  if (asks.agent) throw new No("a credential is given at your own page, never by an agent");
  const who = String(asks.member);
  const keys = credentials(() => db);
  const was = key == null ? undefined : keys.told(who).find((t) => t.name === key);
  if (key != null && !was) throw new No(`no credential called ${key}`);
  // as the doc patches it: a field said null is taken away
  const said = Object.fromEntries(Object.entries({ ...was, ...fields }).filter(([, v]) => v != null));
  const { name = key, check: _, ...rest } = said;
  if (key == null && keys.told(who).some((t) => t.name === name))
    throw new No(`there is a credential called ${String(name)}: change it`);
  try {
    if (given(name, rest, (n) => keys.kept(who, n)).value === null)
      throw new Error(`${String(name)} can't be opened with this server's LINK_KEY: give it again`);
  } catch (e) {
    throw new No((e as Error).message);
  }
  // a fetch whose service refused the last one is run again with this one; a post is its member's to run
  db.run(
    `update catboat_cell set asked = asked + 1 where member = ? and path glob 'sources/*' and formula is null
       and value ->> 'kind' = 'fetch' and value ->> 'credential' = ? and instr(error, ?)`,
    [asks.member, String(name), REFUSED],
  );
}
