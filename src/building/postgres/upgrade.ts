// Brings assemblies in an older PostgreSQL store up to this version.
import type { TransactionSQL } from "bun";

import { promotePg } from "../../store/postgres/migrations.ts";

/** An assembly's SQL ran at every start before 0.5.0, and runs once since. Run what is live in such a store once more, this
 * time for good, as a migration is. The assemblies that wait are to be tried again, as they were tried by the old rule. */
export async function promote(tx: TransactionSQL, schema: string) {
  const [{ exists }] = (await tx`select to_regclass('catboat_assembly_live') is not null as exists`) as [
    { exists: boolean },
  ];
  if (!exists) return;
  const [done] = (await tx`select 1 from catboat_forward where name = 'assembly sql runs once'`) as unknown[];
  if (done) return;
  const live = (await tx`
    select c.code from catboat_assembly_live l
    join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
    where l.name like '%.sql' order by l.name
  `) as { code: string }[];
  if (live.length) {
    await promotePg(tx, schema, async () => {
      for (const { code } of live) if (code.trim()) await tx.unsafe(code);
    });
    await tx`delete from catboat_assembly_live where name like '%.sql'`;
  }
  await tx`
    delete from catboat_assembly_seen where assembly in (
      select id from catboat_assembly where approved is null
        and exists (select 1 from catboat_assembly_code c where c.assembly = catboat_assembly.id and c.name like '%.sql')
    )
  `;
  await tx`
    update catboat_assembly set tested = null, fails = null, trying_until = null
    where approved is null and coalesce(fails, 0) = 0
      and exists (select 1 from catboat_assembly_code c where c.assembly = catboat_assembly.id and c.name like '%.sql')
  `;
  await tx`insert into catboat_forward (name) values ('assembly sql runs once') on conflict do nothing`;
}

/** An older store checks the names of an assembly's files by a rule that refuses a needs file, or a `.md`. Replace it with
 * today's. */
export async function renewNameCheck(tx: TransactionSQL) {
  const old = (await tx`
    select conname from pg_constraint where conrelid = 'catboat_assembly_code'::regclass
      and conname in (
        'code name must be like lists.sql, an-item.js or lists.css',
        'code name must be like a.sql, a.js, a.css or a.needs.json'
      )
  `) as { conname: string }[];
  for (const { conname } of old)
    await tx.unsafe(`alter table catboat_assembly_code drop constraint "${conname}",
      add constraint "code name must be like a.sql, a.js, a.css, a.md or a.needs.json"
        check (name is not null and name ~ '^[a-z][a-z0-9.-]*\\.(css|js|sql|md|needs\\.json)$')`);
}
