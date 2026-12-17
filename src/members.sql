-- The trust network, for an app to take: who's in, who invited them, and their links. `members(db, sql)` runs
-- this before the app's own SQL, and members.rules.sql after it.
-- `asks` says for whom a who asks, and `members` who's in: the doc `members` is said by it, or by an app's
-- `doc_members` that reads it and says more (members.rules.sql).
create table if not exists member (
  id integer primary key,
  name unique constraint "a member needs a name" check (name is not null and trim(name) <> ''),
  inviter integer references member,
  -- 1 for an agent that is a member itself: its own link opens the door, not a page
  agent integer default 0,
  -- the invitation, as it was said: what an app makes of it (a role, as it might be) is the app's
  said default '{}'
);
-- `token` is seal(the link), and unseal(token) says it to whoever may be told: sealed where a secret is said,
-- the link itself where none is.
create table if not exists member_link (
  id integer primary key,
  token unique not null,
  who integer references member,
  -- null for a member's own; a name, for one they made for an agent
  label constraint "a link for an agent needs a name" check (label is null or trim(label) <> ''),
  -- the moment it ends (2027-01-31T00:00:00Z), or null: it doesn't
  until
);
create index if not exists link_who on member_link (who);
create index if not exists member_inviter on member (inviter);
-- a member has one link of their own
create unique index if not exists link_own on member_link (who) where label is null;
-- an agent's who, as `asks` says it: so a doc is asked for one who without reading every link
create index if not exists link_agent on member_link ('agent/' || id) where label is not null;
-- the account of another's (Google's) a member signs in by, where AUTH names a sign-in (`catboat/sign-in`): who
-- says so, and its own name for them. A member has one at most, and a member removed takes theirs
create table if not exists member_account (
  issuer not null,
  subject not null,
  member integer not null unique references member,
  primary key (issuer, subject)
) without rowid;
-- a member signed in by their account, in one browser: the hash of its cookie's value, never the value, and when
-- (milliseconds). Ended, by signing out or otherwise, its row goes, and the cookie opens nothing, wherever it is
create table if not exists member_session (
  token primary key,
  member integer not null references member,
  made integer not null
) without rowid;
create index if not exists member_session_member on member_session (member);
-- who has a live page open right now: updated by catboat on first socket open and last close
create table if not exists present (who not null primary key) without rowid;

-- The views and triggers hold nothing, so they are made anew at each start.
drop view if exists members;
drop view if exists member_colour;
drop view if exists asks;
drop view if exists link;
drop view if exists member_links;
drop trigger if exists link_sealed;
drop trigger if exists member_gone;

-- Where links are sealed (a secret is said), however one is made it isn't kept as it is.
create trigger link_sealed before insert on member_link when new.token is not seal(unseal(new.token)) begin
  select raise(abort, 'a link is kept sealed');
end;

-- A member removed takes their account and their sessions: whoever is given their id next isn't signed in by them.
create trigger member_gone after delete on member begin
  delete from member_account where member = old.id;
  delete from member_session where member = old.id;
end;

-- Whose each link is. A member's own is theirs (an agent that is a member comes in by the door, under its
-- name). One a member made for an agent is the agent's: a who of its own, who stands for that member. A
-- link past its end is nobody's.
create view member_links (token, who, label) as
select l.token, iif(l.label is null, l.who, 'agent/' || l.id), iif(l.label is null and m.agent, m.name, l.label)
  from member_link l join member m on m.id = l.who
  where l.until is null or l.until > strftime('%Y-%m-%dT%H:%M:%SZ', 'now');

-- What catboat asks. An app with links of its own besides (an order's, a guest's) makes this view anew:
-- `select * from member_links union all …`.
create view link (token, who, label) as select token, who, label from member_links;

-- Who asks, and for which member: a member for themself, an agent for the member whose link it has. An
-- agent sees and does what its member may, but for links: it is told none, and deals in none.
create view asks (who, member, agent) as
select id, id, agent from member
union all
select 'agent/' || id, who, 1 from member_link where label is not null;

-- Each member's colour (one of six, by the order they joined): said once, read by members, assemblies and trail.
create view member_colour (member, colour) as
select id, (id - 1) % 6 + 1 from member;

-- The `members` doc. Everyone sees who's in, and who invited them, each with their colour; `yours` are those I may
-- remove (an agent, none); `present` is 1 while they have a live page open (`present` is kept by catboat); `path`
-- is their link, said to whose it is and to whoever invited them, and never to an agent.
create view members (who, doc, kind, key, fields) as
select a.who, 'members', 'a-member', m.id, json_object('name', m.name, 'by', i.name, 'me', m.id = me.id,
    'agent', iif(m.agent, 1, null), 'colour', c.colour,
    'present', iif(p.who is not null, 1, null),
    'yours', not a.agent and m.id <> me.id and i.id is not null and (i.id = me.id or me.inviter is null),
    'path', iif(not a.agent and me.id in (m.id, m.inviter), iif(m.agent, '/mcp/', '/in/') || unseal(l.token), null))
  from asks a join member me on me.id = a.member join member m join member_colour c on c.member = m.id
  left join member i on i.id = m.inviter
  left join member_link l on l.who = m.id and l.label is null
  left join present p on p.who = m.id
union all
-- a link a member made for an agent is seen by that member alone; `ended` once it is past its end
select l.who, 'members', 'a-link', l.id, json_object('name', l.label, 'path', '/mcp/' || unseal(l.token),
    'colour', c.colour, 'until', l.until,
    'ended', iif(l.until <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), 1, null))
  from member_link l join member_colour c on c.member = l.who where l.label is not null;

