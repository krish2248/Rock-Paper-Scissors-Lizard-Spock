# CONTEXT — Rock Paper Scissors Lizard Spock

Living notes for whoever (human or AI) works on this repo next. Keep it current.

## What this is
RPSLS web game. Hook: a transparent pattern-learning bot ("Humans aren't random") plus online play with a friend.
Live: https://krish2248.github.io/Rock-Paper-Scissors-Lizard-Spock/ · Part of the arcade hub: https://krish2248.github.io/arcade/

## History
- 2025-03: original version — Create React App + Redux + styled-components client, simple Socket.IO server in `/server`, separate `RPSLS-server` repo as a "secured" copy.
- Problems found (Dec 2026 audit, brief 05): CRA deprecated; RPSLS-server crashed on start (used `app` before defining it, duplicate `helmet`, missing deps) and required a JWT the client never sent; it also **committed a real `.env` with SECRET_KEY** and hard-coded the same key in `server.js`; choices lived in one global object (two rooms overwrote each other); each choice was broadcast before the opponent picked (cheating possible); random-only bot.
- 2026-12-06: full rebuild (this version).
  - Client rewritten in Vite + TypeScript (no framework). Old CRA client deleted.
  - Server rewritten (ESM, Socket.IO): per-room state, server-side commit-reveal, quick match, best-of 1/3/5, rematch, reconnect by session id, 30 s forfeit, rate-limited room creation, helmet, `/healthz`. No secrets needed at all. Useful parts of RPSLS-server (helmet, rate limiting) were ported; that repo is to be deleted (key leak).
  - Peer-to-peer online mode (PeerJS + SHA-256 commit-reveal) so online play works on static GitHub Pages without any server.
  - Pattern-learning bot + statistics panel; Medium draft in `docs/medium-draft.md`.
  - Shared arcade kit in `src/kit/` (themes, synth sounds, hub bar, cross-game progress in localStorage `arcade:progress`).
- 2026-12-14: themes changed at Krish's request. Removed Neon and Terminal; added Dark (2048-Dark palette: #0d0d0d bg, white text, jade #4caf70 accent) and made it the default. Offered: Dark, Starship (LCARS), Light, Paper. Kit got `mountHubBar({ hideHubThemes })`; a saved theme that is no longer offered falls back to Dark (also in the index.html first-paint script).

## Architecture
- `src/rules.ts` pure rules; `src/bot.ts` predictors + PatternBot; `src/stats.ts` χ², entropy, randomness score.
- `src/hand.ts` SVG hand: palm + 5 finger capsules tweened between poses.
- `src/net/online.ts` one `OnlineSession` interface, two transports (server / p2p). Server chosen iff `VITE_SERVER_URL` set at build.
- `src/telemetry.ts` anonymous aggregate stats to Supabase (only if `VITE_SUPABASE_*` set; schema in `supabase/schema.sql`; global number shown only at ≥ 200 sessions).
- `server/` standalone Node service; Dockerfile, fly.toml, render.yaml.
- Tests: `tests/logic.test.ts` (Vitest, 14 tests), `server/test/server.test.js` (node:test, 7 tests). Browser e2e lives outside the repo (Playwright script used during development: bot mode, all keys, themes, modal, two-browser P2P best-of-3, rematch, leave, mobile, reduced motion).
- CI: `.github/workflows/pages.yml` (test → build → Pages), `server.yml` (server tests).

## Open items / needs Krish
- Rotate the old SECRET_KEY anywhere it was used; delete the `RPSLS-server` repo (needs `gh auth refresh -s delete_repo`).
- Optional: deploy `server/` (Render/Fly/Railway), then set repo variable `VITE_SERVER_URL` → enables quick match.
- Optional: Supabase project → run `supabase/schema.sql`, set `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` repo variables.
- Publish `docs/medium-draft.md` once real aggregate numbers exist.
- Portal build: `ads` adapter in `src/kit/kit.ts` (`setAds`) — plug CrazyGames/GameDistribution SDK there.
