-- The harbour: who of the members is aboard the boat, each saying it for themself.
create table if not exists sailor (member integer primary key references member on delete cascade,
  aboard integer not null default 0 constraint "aboard is 1 or 0" check (aboard in (0, 1)));

-- The harbour's crew, as `../harbour.sql` says it, for a store on PostgreSQL.

create view doc_crew (who, doc, kind, key, fields, sort) as
select a.who, 'crew', 'a-sailor', m.id, jsonb_build_object('name', m.name, 'aboard', coalesce(s.aboard, 0),
    'me', (m.id = a.member)::int, 'colour', c.colour), m.id
  from asks a join member m on m.agent = 0 join catboat_member_colour c on c.member = m.id
    left join sailor s on s.member = m.id;

-- aboard or ashore is my own to say, and an agent of mine says it for me
create or replace function sailor_aboard() returns trigger language plpgsql as $$ begin
  if not exists (select 1 from asks where who = new.who and member = old.key) then
    raise exception 'only they say whether they are aboard' using errcode = 'P0001';
  end if;
  insert into sailor (member, aboard) values (old.key, (coalesce(new.fields ->> 'aboard', '0') <> '0')::int)
    on conflict (member) do update set aboard = excluded.aboard;
  return new;
end $$;
create trigger sailor_aboard instead of update on doc_crew for each row execute function sailor_aboard();
