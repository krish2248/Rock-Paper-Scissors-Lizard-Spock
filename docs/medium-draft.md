# Humans aren't random: I built a Rock-Paper-Scissors-Lizard-Spock bot that reads you

*Draft — Krish Soni*

Ask anyone to "be random" and they'll fail in predictable ways. They avoid repeating a move three times in a row because it *feels* non-random. They switch after a loss. They have a favourite. I wanted to see how fast a tiny, fully transparent bot could pick those habits up — so I built one into my Rock-Paper-Scissors-Lizard-Spock game and made it show its working.

**Play it:** https://krish2248.github.io/Rock-Paper-Scissors-Lizard-Spock/

## Why the lizard and Spock matter

Classic RPS has three moves; RPSLS has five. Each move beats two and loses to two, so a perfectly random player wins, loses and draws 40 / 40 / 20 % of the time, and nobody can guess their next move more than **20 %** of the time. That 20 % is the line the bot has to beat.

## Five predictors, one referee

The bot doesn't use a neural network. It runs five small predictors in parallel, each producing a probability distribution over your next move:

| Predictor | What it learns |
|---|---|
| Favourite move | how often you play each move (recent rounds weigh more) |
| Habit after a move | first-order Markov chain: P(next \| your last move) |
| Two-move pattern | second-order Markov chain: P(next \| your last two moves) |
| Win-stay, lose-shift | how far you "rotate" your move after a win, loss or draw |
| Reacting to me | your move relative to the bot's previous move |

After every round, each predictor is scored on whether its top guess was right, with exponential decay (factor 0.85), so the scoreboard reflects *recent* form — people change strategy mid-game. The bot trusts whichever predictor is currently leading, computes the expected score of each of its five moves against that predictor's distribution, and plays the best one.

Two details keep it honest:

- **8 % random moves.** A bot that always plays the best response is itself predictable; a player who notices can farm it. Mixing in randomness caps how much it can be exploited.
- **It shows its work.** A live panel says what it predicted, how confident it was, which predictor made the call, and its running hit rate against the 20 % chance line.

## Measuring "how random are you"

Three numbers, all computed in the browser:

1. **Chi-square test** of your move counts against uniform (df = 4). The p-value has a closed form for four degrees of freedom: *p = e^(−x/2)(1 + x/2)*. A p below 0.05 means a fair five-sided die would rarely produce a mix as lopsided as yours.
2. **Conditional entropy** H(next | previous) in bits. A random player has log₂5 ≈ 2.32 bits of surprise per move; every bit you lose is something your last move gives away.
3. **The bot's hit rate** versus 20 %.

They combine into a 0–100 "randomness score" shown after 30 rounds. A balanced move mix alone doesn't rescue you: a player who cycles rock → paper → scissors → lizard → spock has a perfect chi-square and zero conditional entropy, and the two-move predictor reads them with over 85 % accuracy within 50 rounds (that's a unit test in the repo).

## What I've seen so far

*(Fill in with real numbers once the anonymous session table has enough rows — the site only displays the global figure after 200 sessions, and never invents it.)*

## Fair online play

The online mode also had a cheating problem: the original version broadcast each player's choice before the opponent picked. Now:

- With the game server, the server holds both choices and only reveals them once both are in.
- Peer-to-peer (no server at all), each browser first sends **SHA-256(round, move, random nonce)**, and reveals the move only after receiving the opponent's commitment. Each side checks the reveal against the hash. Neither player can peek, and neither can change their move after seeing the other's.

## Try to beat it

The only reliable way to beat the bot is to be genuinely random — which, it turns out, is hard for a brain. Post your randomness score.
