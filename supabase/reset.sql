-- Relay Chess: fresh start
-- Paste into Supabase → SQL Editor → New query, then click Run.
-- This permanently deletes every shared game and every rating. It cannot be undone.
-- The tables, rules and functions stay in place, so the site keeps working:
-- the next visitor simply starts a brand-new game.

truncate table public.ratings, public.games restart identity;

-- Optional: also forget every guest player (their "1 player" count, their ids).
-- Guests who come back are signed in again automatically as new players.
-- To include this, remove the two dashes at the start of the next line before running.
-- delete from auth.users where is_anonymous;

-- Check: both numbers should be 0.
select (select count(*) from public.games) as games, (select count(*) from public.ratings) as ratings;
