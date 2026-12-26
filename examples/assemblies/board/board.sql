-- A leaderboard: the top 50 by points, in their places, and my own place wherever it is.
create table if not exists score (member integer primary key references member on delete cascade,
  points integer not null default 0 constraint "points are a whole number" check (typeof(points) = 'integer'));
create index if not exists score_points on score (points desc);

-- A leaderboard: each one's place (equal points, equal place), and the order they stand in.
create view ranked (member, points, place, at) as
select member, points, rank() over (order by points desc), row_number() over (order by points desc, member)
  from score;

create view doc_board (who, doc, kind, key, fields, sort) as
select a.who, 'board', 'my-score', a.member, json_object('points', coalesce(r.points, 0), 'place', r.place), 0
  from asks a left join ranked r on r.member = a.member
union all
select a.who, 'board', 'a-player', r.member,
    json_object('name', m.name, 'points', r.points, 'place', r.place, 'me', r.member = a.member), r.at
  from asks a join ranked r join member m on m.id = r.member where r.at <= 50;

-- my points, as I say them
create trigger scored instead of update on doc_board when new.kind = 'my-score' and new.fields ->> 'by' is null begin
  insert into score (member, points) select member, new.fields ->> 'points' from asks where who = new.who
    on conflict (member) do update set points = excluded.points where points is not excluded.points;
end;
-- or so many more than they are (`by`), or fewer: two taps, one after the other, are two points
create trigger scored_by instead of update on doc_board when new.kind = 'my-score' and new.fields ->> 'by' is not null begin
  insert into score (member, points) select member, new.fields ->> 'by' from asks where who = new.who
    on conflict (member) do update set points = points + excluded.points;
end;
