// Small, honest statistics for the "how predictable are you" panel.
import { MOVES, type Move, idx } from './rules';
import type { Round } from './bot';

export function counts(moves: Move[]): number[] {
  const c = Array(MOVES.length).fill(0);
  moves.forEach((m) => c[idx(m)]++);
  return c;
}

/** Pearson chi-square goodness of fit against uniform over 5 moves (df = 4). */
export function chiSquareUniform(moves: Move[]): { chi2: number; p: number; df: number } {
  const n = moves.length;
  const e = n / MOVES.length;
  const chi2 = n === 0 ? 0 : counts(moves).reduce((s, o) => s + (o - e) ** 2 / e, 0);
  return { chi2, p: chiSquareSurvivalDf4(chi2), df: 4 };
}

/** Exact survival function of chi-square with 4 degrees of freedom: P(X ≥ x) = e^(−x/2)(1 + x/2). */
export const chiSquareSurvivalDf4 = (x: number): number => Math.exp(-x / 2) * (1 + x / 2);

/** Shannon entropy in bits. */
export function entropy(c: number[]): number {
  const n = c.reduce((a, b) => a + b, 0);
  return n === 0 ? 0 : -c.reduce((s, x) => (x ? s + (x / n) * Math.log2(x / n) : s), 0);
}

/** H(next move | previous move), in bits; max log2(5) ≈ 2.32 for a perfectly random player. */
export function conditionalEntropy(moves: Move[]): number {
  if (moves.length < 2) return Math.log2(MOVES.length);
  const table = MOVES.map(() => Array(MOVES.length).fill(0));
  for (let i = 1; i < moves.length; i++) table[idx(moves[i - 1])][idx(moves[i])]++;
  const total = moves.length - 1;
  return table.reduce((s, row) => {
    const n = row.reduce((a, b) => a + b, 0);
    return s + (n / total) * entropy(row);
  }, 0);
}

export interface RandomnessReport {
  score: number; // 0..100
  chi: { chi2: number; p: number };
  condEntropyBits: number;
  botAccuracy: number;
  lines: string[];
}

/**
 * Randomness score, 0–100. Three parts, each in [0,1]:
 *  - balance:   how even your move counts are (1 − normalised chi-square deviation)
 *  - surprise:  conditional entropy / log2(5)  (are you predictable from your last move?)
 *  - evasion:   how close the bot's hit rate is to the 20% a coin-flipper would allow
 * Small samples are noisy — the UI only shows this after 30 rounds and says so.
 */
export function randomnessReport(history: Round[], botAccuracy: number): RandomnessReport {
  const moves = history.map((r) => r.player);
  const chi = chiSquareUniform(moves);
  const maxH = Math.log2(MOVES.length);
  const condH = conditionalEntropy(moves);
  const balance = 1 - Math.min(1, chi.chi2 / (moves.length || 1));
  const surprise = Math.min(1, condH / maxH);
  const evasion = Math.max(0, Math.min(1, 1 - (botAccuracy - 0.2) / 0.5));
  const score = Math.round(100 * (0.3 * balance + 0.35 * surprise + 0.35 * evasion));
  const lines = [
    chi.p < 0.05
      ? `Your move mix is lopsided (χ² = ${chi.chi2.toFixed(1)}, p = ${fmtP(chi.p)}) — a fair die would rarely look like this.`
      : `Your move mix is consistent with random (χ² = ${chi.chi2.toFixed(1)}, p = ${fmtP(chi.p)}).`,
    `Knowing your last move removes ${(maxH - condH).toFixed(2)} of ${maxH.toFixed(2)} bits of surprise from your next one.`,
    `The bot guessed your next move ${(botAccuracy * 100).toFixed(0)}% of the time (chance level: 20%).`,
  ];
  return { score, chi, condEntropyBits: condH, botAccuracy, lines };
}

export const fmtP = (p: number): string => (p < 0.001 ? '< 0.001' : p.toFixed(p < 0.01 ? 3 : 2));
