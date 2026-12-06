// Rock-Paper-Scissors-Lizard-Spock rules. Pure, no DOM — shared by client, bot and tests.
export const MOVES = ['rock', 'paper', 'scissors', 'lizard', 'spock'] as const;
export type Move = (typeof MOVES)[number];
export type Outcome = 'win' | 'lose' | 'draw';

/** For each move, the two moves it defeats and the verb used. */
export const BEATS: Record<Move, Partial<Record<Move, string>>> = {
  scissors: { paper: 'cuts', lizard: 'decapitates' },
  paper: { rock: 'covers', spock: 'disproves' },
  rock: { lizard: 'crushes', scissors: 'crushes' },
  lizard: { spock: 'poisons', paper: 'eats' },
  spock: { scissors: 'smashes', rock: 'vaporizes' },
};

export const KEYS: Record<string, Move> = { r: 'rock', p: 'paper', s: 'scissors', l: 'lizard', k: 'spock' };

export const isMove = (x: unknown): x is Move => typeof x === 'string' && (MOVES as readonly string[]).includes(x);

/** Outcome from the point of view of `a`. */
export function judge(a: Move, b: Move): Outcome {
  if (a === b) return 'draw';
  return BEATS[a][b] ? 'win' : 'lose';
}

/** "Spock vaporizes Rock" — or "Rock and Rock: a draw". */
export function explain(a: Move, b: Move): string {
  const cap = (m: Move) => m[0].toUpperCase() + m.slice(1);
  if (a === b) return `${cap(a)} meets ${cap(b)} — a draw`;
  const [w, l] = BEATS[a][b] ? [a, b] : [b, a];
  return `${cap(w)} ${BEATS[w][l]} ${cap(l)}`;
}

/** The two moves that beat `m`. */
export const countersOf = (m: Move): Move[] => MOVES.filter((x) => BEATS[x][m]);

export const idx = (m: Move): number => MOVES.indexOf(m);
