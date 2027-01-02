-- The members' views, made again at every start, before the app's own SQL, which may read them (`members.ts` says the order, and has
-- the view `asks`). An app may use any view whose name doesn't begin with `catboat_`. How they stand on each other:
--
--   asks           every `who` there is, and the member each acts for. All the rest read it
--   member_links   who each link is; and `link`, which is the same unless the app has made its own
--   members        the rows of the doc `members`; and `doc_members`, which is the same unless the app has made its own
--   docs           the rows of every doc, made last (`makeAgain`, in `members.ts`)

-- When a member is removed, their account and their sessions go too.
create trigger catboat_member_gone after delete on member begin
  delete from catboat_account where member = old.id;
  delete from catboat_session where member = old.id;
end;

-- Who each link is, while it works. `agent` is 1 if the link is an agent's, and 0 if it is a person's. An app with links of its own,
-- for guests, adds them in a view: `create view link (token, who, agent) as select token, who, agent from member_links union all …`.
create view member_links (token, who, agent) as
select l.token, iif(l.label is null, l.member, 'agent/' || l.id), iif(l.label is not null or m.agent, 1, 0)
  from catboat_link l join member m on m.id = l.member
  where l.until is null or l.until > strftime('%Y-%m-%dT%H:%M:%SZ', 'now');

-- The name of each agent: one that is a member itself, or one that has a link a member made. Assemblies and the trail read this.
create view catboat_agent_name (who, name) as
select id, name from member where agent
union all
select 'agent/' || id, label from catboat_link where label is not null;

-- Each member's colour, one of six, in the order they joined.
create view catboat_member_colour (member, colour) as
select id, (id - 1) % 6 + 1 from member;

-- The doc `members`. Everyone sees who is in the app, and who invited each of them, and every person sees each one's link: they
-- trust each other, so any of them can give somebody theirs again, or show it to another device.
--
--   yours     1 if I may remove them, which an agent never may
--   present   1 while they have a page open
--   path      their link while it works, shown to every person, and never to an agent
--   ended     1, in place of `path`, once it is an invitation past its end
--   account   the account they sign in with, in place of `path`, shown to them and to whoever invited them
create view members (who, doc, kind, key, fields) as
select a.who, 'members', 'a-member', m.id,
  -- `json_patch` leaves `account` and `ended` out if they are null
  json_patch(
    json_object('name', m.name, 'by', i.name, 'me', m.id = me.id,
      'agent', iif(m.agent, 1, null), 'colour', c.colour,
      'present', iif(p.who is not null, 1, null),
      'yours', not a.agent and m.id <> me.id and i.id is not null and (i.id = me.id or me.inviter is null),
      'path', iif(not a.agent and acc.member is null and (l.until is null or l.until > strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        iif(m.agent, '/mcp/', '/in/') || decrypt(l.token), null)),
    json_object('account', iif(not a.agent and me.id in (m.id, m.inviter), acc.issuer || ':' || acc.subject, null),
      'ended', iif(not a.agent and acc.member is null and l.until <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), 1, null)))
  from asks a join member me on me.id = a.member join member m join catboat_member_colour c on c.member = m.id
  left join member i on i.id = m.inviter
  left join catboat_link l on l.member = m.id and l.label is null
  -- a store may still have accounts from when people signed in with them
  left join catboat_account acc on acc.member = m.id and exists (select 1 from catboat_auth where mode = 'accounts')
  left join catboat_present p on p.who = m.id
union all
-- the links I made for agents, which nobody else sees
select l.member, 'members', 'a-link', l.id, json_object('name', l.label, 'path', '/mcp/' || decrypt(l.token),
    'colour', c.colour, 'until', l.until,
    'ended', iif(l.until <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), 1, null))
  from catboat_link l join catboat_member_colour c on c.member = l.member where l.label is not null
union all
-- the browsers I am signed in on, where people sign in with accounts, which nobody else sees
select s.member, 'members', 'a-session', s.sid, json_object('made', s.made, 'used', s.used)
  from catboat_session s join catboat_auth a on a.mode = 'accounts'
  where s.sid <> ''
    and s.made > unixepoch('now', 'subsec') * 1000 - a.max_age
    and (a.idle = 0 or s.used > unixepoch('now', 'subsec') * 1000 - a.idle);
