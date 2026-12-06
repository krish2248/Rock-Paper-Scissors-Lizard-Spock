import { describe, it, expect } from 'vitest';
import { MOVES, judge, explain, countersOf, type Move } from '../src/rules';
import { PatternBot, bestResponse } from '../src/bot';
import { chiSquareUniform, chiSquareSurvivalDf4, conditionalEntropy, randomnessReport } from '../src/stats';
import { seeded } from '../src/kit/kit';

describe('rules', () => {
  it('covers all 25 pairs: 5 draws, each move beats exactly 2 and loses to exactly 2', () => {
    for (const a of MOVES) {
      const res = MOVES.map((b) => judge(a, b));
      expect(res.filter((r) => r === 'draw')).toHaveLength(1);
      expect(res.filter((r) => r === 'win')).toHaveLength(2);
      expect(res.filter((r) => r === 'lose')).toHaveLength(2);
      for (const b of MOVES) if (a !== b) expect(judge(b, a)).toBe(judge(a, b) === 'win' ? 'lose' : 'win');
    }
  });
  it.each([
    ['spock', 'rock', 'Spock vaporizes Rock'],
    ['rock', 'spock', 'Spock vaporizes Rock'],
    ['lizard', 'paper', 'Lizard eats Paper'],
    ['scissors', 'lizard', 'Scissors decapitates Lizard'],
  ] as [Move, Move, string][])('explains %s vs %s', (a, b, text) => expect(explain(a, b)).toBe(text));
  it('knows the counters of each move', () => {
    expect(countersOf('rock').sort()).toEqual(['paper', 'spock']);
  });
});

describe('bot', () => {
  it('best response to a certain rock is paper or spock', () => {
    expect(['paper', 'spock']).toContain(bestResponse([1, 0, 0, 0, 0]));
  });

  it('crushes a player who always plays the same move', () => {
    const bot = new PatternBot(seeded(1));
    let botWins = 0;
    for (let i = 0; i < 100; i++) {
      const d = bot.decide();
      if (judge(d.move, 'lizard') === 'win') botWins++;
      bot.observe('lizard', d.move);
    }
    expect(botWins).toBeGreaterThan(80);
  });

  it('learns a cycle (rock→paper→scissors→lizard→spock) via the Markov predictor', () => {
    const bot = new PatternBot(seeded(2));
    let hits = 0;
    for (let i = 0; i < 150; i++) {
      const player = MOVES[i % 5];
      const d = bot.decide();
      if (i >= 50 && d.predicted === player) hits++;
      bot.observe(player, d.move);
    }
    expect(hits / 100).toBeGreaterThan(0.85);
  });

  it('cannot predict a truly random player much better than chance', () => {
    const rng = seeded(3);
    const bot = new PatternBot(seeded(4));
    for (let i = 0; i < 2000; i++) {
      const p = MOVES[Math.floor(rng() * 5)];
      bot.observe(p, bot.decide().move);
    }
    expect(bot.accuracy).toBeGreaterThan(0.14);
    expect(bot.accuracy).toBeLessThan(0.27);
  });
});

describe('stats', () => {
  it('chi-square df=4 survival matches known critical values', () => {
    expect(chiSquareSurvivalDf4(9.488)).toBeCloseTo(0.05, 3);
    expect(chiSquareSurvivalDf4(0)).toBe(1);
  });
  it('flags a lopsided sample and accepts an even one', () => {
    expect(chiSquareUniform(Array(50).fill('rock')).p).toBeLessThan(0.001);
    expect(chiSquareUniform(MOVES.flatMap((m) => Array(10).fill(m))).p).toBeCloseTo(1, 5);
  });
  it('conditional entropy is zero for a deterministic cycle', () => {
    const seq = Array.from({ length: 100 }, (_, i) => MOVES[i % 5]);
    expect(conditionalEntropy(seq)).toBeCloseTo(0, 5);
  });
  it('randomness score is low for a repetitive player', () => {
    const h = Array.from({ length: 40 }, () => ({ player: 'rock' as Move, bot: 'paper' as Move }));
    expect(randomnessReport(h, 0.95).score).toBeLessThan(20);
  });
});
