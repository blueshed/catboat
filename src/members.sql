-- The trust network's views and table trigger, remade at every start by `members(db, sql)` before the app's own SQL
-- (its tables are created once from members.tables.sql; members.rules.sql runs after the app's SQL).
-- `asks`, `member_links`, `link` and `members` are shared views; internal views and triggers are prefixed `catboat_`.

-- A member removed takes their account and their sessions: whoever is given their id next isn't signed in by them.
create trigger catboat_member_gone after delete on member begin
  delete from catboat_account where member = old.id;
  delete from catboat_session where member = old.id;
end;

-- Whose each built-in link is: `agent` is 1 for an agent member or a delegated agent link, 0 for a person's own link.
-- A link past its end is nobody's. An app with guest links of its own writes `create view link (token, who, agent) as
-- select token, who, agent from member_links union all ...`.
create view member_links (token, who, agent) as
select l.token, iif(l.label is null, l.member, 'agent/' || l.id), iif(l.label is not null or m.agent, 1, 0)
  from catboat_link l join member m on m.id = l.member
  where l.until is null or l.until > strftime('%Y-%m-%dT%H:%M:%SZ', 'now');

-- Display name for every agent who (agent members and delegated agent links), read by assemblies and trail.
create view catboat_agent_name (who, name) as
select id, name from member where agent
union all
select 'agent/' || id, label from catboat_link where label is not null;

-- Who asks, and for which member: a member for themself, an agent for the member whose link it has. An
-- agent sees and does what its member may, but for links: it is told none, and deals in none. A member's doc
-- sources read as `compute/<id>`, an agent of theirs: what a cell holds an agent may read, and is never a link. That
-- line is only where the store holds compute's cells (`members.ts` leaves it out elsewhere).
create view asks (who, member, agent) as
select id, id, agent from member
union all
select 'agent/' || id, member, 1 from catboat_link where label is not null
union all select 'compute/' || id, id, 1 from member where not agent -- compute's
;

-- Each member's colour (one of six, by the order they joined): said once, read by members, assemblies and trail.
create view catboat_member_colour (member, colour) as
select id, (id - 1) % 6 + 1 from member;

-- The `members` doc. Everyone sees who's in, and who invited them, each with their colour; `yours` are those I may
-- remove (an agent, none); `present` is 1 while they have a live page open (`catboat_present` is kept by catboat);
-- `path` is their link, said to whose it is and to whoever invited them, and never to an agent (or once bound to an
-- account in AUTH mode, where `account` is shown instead and `a-session` rows list the member's own sessions).
create view members (who, doc, kind, key, fields) as
select a.who, 'members', 'a-member', m.id,
  iif(
    exists (select 1 from catboat_auth where mode = 'accounts') and not a.agent and me.id in (m.id, m.inviter) and acc.member is not null,
    json_patch(
      json_object('name', m.name, 'by', i.name, 'me', m.id = me.id,
        'agent', iif(m.agent, 1, null), 'colour', c.colour,
        'present', iif(p.who is not null, 1, null),
        'yours', not a.agent and m.id <> me.id and i.id is not null and (i.id = me.id or me.inviter is null),
        'path', null),
      json_object('account', acc.issuer || ':' || acc.subject)
    ),
    json_object('name', m.name, 'by', i.name, 'me', m.id = me.id,
      'agent', iif(m.agent, 1, null), 'colour', c.colour,
      'present', iif(p.who is not null, 1, null),
      'yours', not a.agent and m.id <> me.id and i.id is not null and (i.id = me.id or me.inviter is null),
      'path', iif(not a.agent and me.id in (m.id, m.inviter), iif(m.agent, '/mcp/', '/in/') || decrypt(l.token), null))
  )
  from asks a join member me on me.id = a.member join member m join catboat_member_colour c on c.member = m.id
  left join member i on i.id = m.inviter
  left join catboat_link l on l.member = m.id and l.label is null
  left join catboat_account acc on acc.member = m.id
  left join catboat_present p on p.who = m.id
union all
-- a link a member made for an agent is seen by that member alone; `ended` once it is past its end
select l.member, 'members', 'a-link', l.id, json_object('name', l.label, 'path', '/mcp/' || decrypt(l.token),
    'colour', c.colour, 'until', l.until,
    'ended', iif(l.until <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), 1, null))
  from catboat_link l join catboat_member_colour c on c.member = l.member where l.label is not null
union all
-- a member's own active sessions in account mode (never exposed in link mode or to agents/other members)
select s.member, 'members', 'a-session', s.sid, json_object('made', s.made, 'used', s.used)
  from catboat_session s join catboat_auth a on a.mode = 'accounts'
  where s.sid <> ''
    and s.made > unixepoch('now', 'subsec') * 1000 - a.max_age
    and (a.idle = 0 or s.used > unixepoch('now', 'subsec') * 1000 - a.idle);
