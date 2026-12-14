# Rock Paper Scissors Lizard Spock — *Humans aren't random*

![Screenshot](docs/screenshot.png)

**Play:** https://krish2248.github.io/Rock-Paper-Scissors-Lizard-Spock/

RPSLS against a bot that learns your patterns and shows you how predictable you are — or against a friend online.

## Features
- **Pattern-learning bot**: five predictors (move frequency, Markov order 1 and 2, win-stay/lose-shift, reaction to the bot's last move), weighted by exponentially-decayed accuracy; plays the best response to the leading predictor with 8 % randomness. See [`src/bot.ts`](src/bot.ts) and the write-up in [`docs/medium-draft.md`](docs/medium-draft.md).
- **Live insight panel**: what the bot predicted and how sure it was, predictor accuracy chart vs the 20 % chance line, your move distribution vs uniform with a χ² test, and a 0–100 randomness score after 30 rounds.
- **Online play, two ways**
  - *Peer-to-peer* (default on the live site): WebRTC via PeerJS, room codes + share links, best of 1/3/5, rematch, 30 s disconnect forfeit. Moves use SHA-256 commit-reveal so nobody can peek.
  - *Server* (`server/`): Socket.IO with per-room state, quick match, server-side reveal only after both chose, rate-limited room creation, `/healthz`. Used when the client is built with `VITE_SERVER_URL`.
- Hand gestures drawn as SVG that genuinely morph between moves; countdown, reveal shimmer, synthesized sounds (no audio files), global mute.
- Themes: Dark (default; near-black with jade-green accent, as in 2048-Dark), Starship (LCARS-inspired, original shapes/colours), Light and Paper.
- Keyboard: **R P S L K**, **M** to mute. Respects `prefers-reduced-motion`.

## Run locally
```bash
npm install
npm run dev          # client at http://localhost:5173
npm test             # rules, bot and statistics tests (Vitest)

cd server && npm install && npm start   # optional server on :4000
npm test                                # server tests: 25-pair rules, room isolation, no early reveal, forfeit, quick match
```
Set `VITE_SERVER_URL=http://localhost:4000` in `.env` to make the client use the server instead of peer-to-peer.

## Deploy the server (optional)
`server/Dockerfile`, `server/fly.toml` and `render.yaml` are ready. After deploying, set the repo variable `VITE_SERVER_URL` (Settings → Variables) and re-run the Pages workflow.

## Tech
Vite + TypeScript (no framework), Vitest, Node + Socket.IO + helmet + express-rate-limit, PeerJS, GitHub Actions → GitHub Pages.

Fan-made; not affiliated with any TV show or studio. MIT licence.
