// "Humans aren't random" — an online-learning bot.
// Several predictors each produce a probability distribution over the player's NEXT move.
// Each predictor's recent accuracy is tracked with exponential decay; the bot trusts the
// best one, plays the move with the highest expected payoff against its prediction, and
// mixes in a little randomness so it can't be exploited by a player who reads it back.
import { MOVES, type Move, idx, judge } from './rules';

const N = MOVES.length;
export type Dist = number[]; // length 5, sums to 1

export interface Round {
  player: Move;
  bot: Move;
}

export interface Predictor {
  id: string;
  label: string;
  describe: string;
  predict(history: Round[]): Dist;
}

const uniform = (): Dist => Array(N).fill(1 / N);
const normalize = (c: number[]): Dist => {
  const s = c.reduce((a, b) => a + b, 0);
  return s > 0 ? c.map((x) => x / s) : uniform();
};
const mod = (a: number) => ((a % N) + N) % N;
export const argmax = (d: Dist): number => d.reduce((best, x, i) => (x > d[best] ? i : best), 0);

/** Laplace-smoothed frequency of the player's moves. */
const frequency: Predictor = {
  id: 'freq',
  label: 'Favourite move',
  describe: 'counts which move you play most often',
  predict(h) {
    const c = Array(N).fill(0.5);
    // Recent moves weigh more: people drift.
    h.forEach((r, i) => (c[idx(r.player)] += 0.97 ** (h.length - 1 - i)));
    return normalize(c);
  },
};

/** Markov chain on the player's own previous k moves. */
function markov(order: 1 | 2): Predictor {
  return {
    id: `markov${order}`,
    label: order === 1 ? 'Habit after a move' : 'Two-move pattern',
    describe:
      order === 1 ? 'learns what you tend to play after each move' : 'learns what you play after each pair of moves',
    predict(h) {
      if (h.length < order + 1) return uniform();
      const ctx = h.slice(-order).map((r) => r.player).join();
      const c = Array(N).fill(0.3);
      for (let i = order; i < h.length; i++) {
        const key = h.slice(i - order, i).map((r) => r.player).join();
        if (key === ctx) c[idx(h[i].player)] += 0.98 ** (h.length - 1 - i);
      }
      return normalize(c);
    },
  };
}

/** Win-stay / lose-shift: learns how far you rotate your move after a win, loss or draw. */
const winStay: Predictor = {
  id: 'wsls',
  label: 'Win-stay, lose-shift',
  describe: 'learns whether you repeat after winning and switch after losing',
  predict(h) {
    if (h.length < 2) return uniform();
    const last = h[h.length - 1];
    const lastOutcome = judge(last.player, last.bot);
    const shift = Array(N).fill(0.3);
    for (let i = 1; i < h.length; i++) {
      const prev = h[i - 1];
      if (judge(prev.player, prev.bot) !== lastOutcome) continue;
      shift[mod(idx(h[i].player) - idx(prev.player))] += 0.97 ** (h.length - 1 - i);
    }
    const out = Array(N).fill(0);
    shift.forEach((w, s) => (out[mod(idx(last.player) + s)] += w));
    return normalize(out);
  },
};

/** Reaction to the bot: learns your move relative to what the bot just played. */
const reactive: Predictor = {
  id: 'react',
  label: 'Reacting to me',
  describe: "learns how you respond to the bot's last move",
  predict(h) {
    if (h.length < 2) return uniform();
    const rel = Array(N).fill(0.3);
    for (let i = 1; i < h.length; i++) rel[mod(idx(h[i].player) - idx(h[i - 1].bot))] += 0.97 ** (h.length - 1 - i);
    const lastBot = idx(h[h.length - 1].bot);
    const out = Array(N).fill(0);
    rel.forEach((w, s) => (out[mod(lastBot + s)] += w));
    return normalize(out);
  },
};

export const PREDICTORS: Predictor[] = [frequency, markov(1), markov(2), winStay, reactive];

/** Expected score (+1 win, −1 loss) for each bot move against a predicted distribution. */
export function bestResponse(pred: Dist): Move {
  let best = 0;
  let bestEv = -Infinity;
  MOVES.forEach((m, i) => {
    const ev = MOVES.reduce((s, p, j) => {
      const o = judge(m, p);
      return s + pred[j] * (o === 'win' ? 1 : o === 'lose' ? -1 : 0);
    }, 0);
    if (ev > bestEv + 1e-12) {
      bestEv = ev;
      best = i;
    }
  });
  return MOVES[best];
}

export interface Decision {
  move: Move;
  predicted: Move; // what the bot thinks you'll play
  confidence: number; // probability it assigns to that prediction
  predictorId: string;
  random: boolean;
}

export interface PredictorScore {
  id: string;
  score: number; // decayed accuracy, 0..1
  hits: number;
  total: number;
  trace: number[]; // score after each round, for the chart
}

export class PatternBot {
  history: Round[] = [];
  scores: PredictorScore[] = PREDICTORS.map((p) => ({ id: p.id, score: 0.2, hits: 0, total: 0, trace: [] }));
  hits = 0; // rounds where the bot's chosen prediction was right
  private pending: { dists: Dist[]; decision: Decision } | null = null;

  constructor(
    private rng: () => number = Math.random,
    private epsilon = 0.08,
    private decay = 0.85,
  ) {}

  decide(): Decision {
    const dists = PREDICTORS.map((p) => p.predict(this.history));
    // Trust the predictor with the best recent accuracy.
    let bi = 0;
    this.scores.forEach((s, i) => s.score > this.scores[bi].score && (bi = i));
    const dist = dists[bi];
    const pi = argmax(dist);
    const warmup = this.history.length < 3;
    const random = warmup || this.rng() < this.epsilon;
    const move = random ? MOVES[Math.floor(this.rng() * N)] : bestResponse(dist);
    const decision: Decision = {
      move,
      predicted: MOVES[pi],
      confidence: dist[pi],
      predictorId: PREDICTORS[bi].id,
      random,
    };
    this.pending = { dists, decision };
    return decision;
  }

  /** Feed the actual round back in; updates every predictor's accuracy. */
  observe(player: Move, bot: Move): void {
    const pending = this.pending ?? { dists: PREDICTORS.map((p) => p.predict(this.history)), decision: null };
    pending.dists.forEach((d, i) => {
      const s = this.scores[i];
      const hit = MOVES[argmax(d)] === player ? 1 : 0;
      s.hits += hit;
      s.total += 1;
      s.score = this.decay * s.score + (1 - this.decay) * hit;
      s.trace.push(s.score);
    });
    if (pending.decision && pending.decision.predicted === player) this.hits++;
    this.history.push({ player, bot });
    this.pending = null;
  }

  get accuracy(): number {
    return this.history.length ? this.hits / this.history.length : 0;
  }
}
