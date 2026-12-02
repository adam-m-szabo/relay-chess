# Relay Chess

A chess game passed between strangers. Each player gets a position from a shared game, plays one move, and sees how accurate it was. Then the board goes to someone else.

- **Relay**: shared games stored in Supabase. Players are signed in as guests automatically; no account needed.
- **Solo**: practice on your own device. The engine plays the other players' moves at random strengths.

## How it works

| Part | Where it runs |
|---|---|
| The website (`public/`) | Cloudflare Workers static assets (`wrangler.jsonc`), no build step |
| Chess rules | [chess.js](https://github.com/jhlywa/chess.js) 0.10.3, loaded from cdnjs |
| Move analysis | Stockfish 10 (asm.js), in a Web Worker in the player's browser |
| Games, ratings, guest accounts | Supabase (Postgres + Auth with anonymous sign-ins) |

Scoring uses the Lichess formulas: the win-% drop caused by the move gives the accuracy (0–100) and the label (Best under 2, Good under 6, Inaccuracy under 15, Blunder 15 or more).

## Setup

1. **Database**: in Supabase, open SQL Editor → New query, paste `supabase/schema.sql`, and click Run. It is safe to run again after changes.
2. **Guest play**: in Supabase, go to Authentication → Sign In / Providers and turn on *Allow anonymous sign-ins*.
3. **Config**: `public/config.js` holds the Supabase project URL and publishable key. Both are public by design.
4. **Hosting**: in Cloudflare, go to Compute → Workers & Pages → Create application, import this repository, leave the build command empty and keep the deploy command `npx wrangler deploy`. `wrangler.jsonc` tells Cloudflare to serve the `public/` folder.

## Fresh start

To wipe all shared games and ratings (for example after testing), run `supabase/reset.sql` in the SQL Editor. It keeps the tables and rules, so the site keeps working. One optional line in it also removes every guest player. Solo stats live on each device; clear them from the Profile tab in Solo mode.

## Rules you can tune

In `supabase/schema.sql`:
- `_repeat_gap()`: how many moves by others must come before a player gets the same game again (default 4).
- `_claim_ttl()`: how long an untouched position stays reserved for its player (default 24 hours).
