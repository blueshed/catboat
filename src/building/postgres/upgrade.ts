// A store on PostgreSQL from before 0.5.0 brought forward: an assembly's SQL ran at every start then, and runs once since.
import type { TransactionSQL } from "bun";

import { promotePg } from "../../store/postgres/migrations.ts";

/** Run the SQL of the assemblies live in a store of before 0.5.0 once more, now for good, as its migrations are, and have what
 * waits tried anew: its SQL ran at every start then. */
export async function promote(tx: TransactionSQL, schema: string) {
  const [{ exists }] = (await tx`select to_regclass('catboat_assembly_live') is not null as exists`) as [
    { exists: boolean },
  ];
  if (!exists) return;
  const [ran] = (await tx`select 1 from catboat_forward where name = 'assembly sql runs once'`) as unknown[];
  if (ran) return;
  const rows = (await tx`
    select c.code from catboat_assembly_live l
    join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
    where l.name like '%.sql' order by l.name
  `) as { code: string }[];
  if (rows.length) {
    await promotePg(tx, schema, async () => {
      for (const { code } of rows) if (code.trim()) await tx.unsafe(code);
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
