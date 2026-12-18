-- A leaderboard: the top 50 by points, in their places, and my own place wherever it is.
create table if not exists score (member integer primary key references member on delete cascade,
  points integer not null default 0 constraint "points are a whole number" check (typeof(points) = 'integer'));
create index if not exists score_points on score (points desc);
