// Online play behind one interface, two transports:
//  - ServerSession: Socket.IO server (rooms, quick match, server-side commit-reveal).
//    Used when VITE_SERVER_URL is set at build time.
//  - PeerSession: browser-to-browser WebRTC (PeerJS public broker) with a cryptographic
//    commit-reveal: each side first sends SHA-256(move + nonce), and only reveals the move
//    once both commitments have arrived — so neither side can peek, and neither can change
//    its move after seeing the other's. Works on static hosting with no server of our own.
import { judge, isMove, type Move, type Outcome } from '../rules';

export interface RoundResult {
  round: number;
  you: Move;
  opp: Move;
  outcome: Outcome;
  score: [number, number];
  matchOver: boolean;
}

export interface OnlineEvents {
  status(text: string): void;
  waiting(code: string): void;
  start(info: { code: string; bestOf: number; rematch?: boolean }): void;
  opponentChose(): void;
  round(r: RoundResult): void;
  opponentLeft(ms: number): void;
  opponentBack(): void;
  forfeit(): void;
  rematchRequested(): void;
  error(message: string): void;
}

export interface OnlineSession {
  readonly kind: 'server' | 'p2p';
  choose(move: Move): void;
  rematch(): void;
  leave(): void;
}

export const SERVER_URL: string | undefined = import.meta.env.VITE_SERVER_URL || undefined;

function sessionId(): string {
  let id = sessionStorage.getItem('rpsls:sid');
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem('rpsls:sid', id);
  }
  return id;
}

export async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const makeCode = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');

// ---------------------------------------------------------------- Server transport
export async function serverSession(
  mode: { type: 'create' | 'join' | 'queue'; code?: string; bestOf: number },
  ev: OnlineEvents,
): Promise<OnlineSession> {
  const { io } = await import('socket.io-client');
  const socket = io(SERVER_URL!, { auth: { sessionId: sessionId() }, transports: ['websocket', 'polling'] });
  let bestOf = mode.bestOf;
  ev.status('Connecting to server…');
  socket.on('connect_error', () => ev.error('Cannot reach the game server. Try peer-to-peer mode.'));
  socket.on('room', (r: { code: string; players: number; bestOf: number }) => {
    bestOf = r.bestOf;
    if (r.players < 2) ev.waiting(r.code);
  });
  socket.on('start', (s: { code: string; rematch?: boolean }) => ev.start({ code: s.code, bestOf, rematch: s.rematch }));
  socket.on('opponent-chose', () => ev.opponentChose());
  socket.on('round', (r: RoundResult) => ev.round(r));
  socket.on('opponent-left', (p: { forfeitInMs: number }) => ev.opponentLeft(p.forfeitInMs));
  socket.on('opponent-back', () => ev.opponentBack());
  socket.on('forfeit', () => ev.forfeit());
  socket.on('rematch-requested', () => ev.rematchRequested());

  await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
  const ack = await new Promise<{ ok: boolean; code?: string; error?: string }>((resolve) => {
    if (mode.type === 'join') socket.emit('join', { code: mode.code }, resolve);
    else if (mode.type === 'queue') socket.emit('queue', { bestOf: mode.bestOf }, resolve);
    else socket.emit('create', { bestOf: mode.bestOf }, resolve);
  });
  if (!ack.ok) {
    socket.close();
    throw new Error(ack.error ?? 'Could not join');
  }
  return {
    kind: 'server',
    choose: (move) => socket.emit('choose', { move }),
    rematch: () => socket.emit('rematch'),
    leave: () => {
      socket.emit('leave');
      socket.close();
    },
  };
}

// ---------------------------------------------------------------- Peer-to-peer transport
type Msg =
  | { t: 'hello'; bestOf: number; v: 2 }
  | { t: 'commit'; round: number; hash: string }
  | { t: 'reveal'; round: number; move: Move; nonce: string }
  | { t: 'rematch' }
  | { t: 'bye' };

const PEER_PREFIX = 'krish-rpsls-v2-';

export async function peerSession(
  mode: { type: 'create' | 'join'; code?: string; bestOf: number },
  ev: OnlineEvents,
): Promise<OnlineSession> {
  const { default: Peer } = await import('peerjs');
  const code = mode.type === 'create' ? makeCode() : (mode.code ?? '').toUpperCase().trim();
  const peer = mode.type === 'create' ? new Peer(PEER_PREFIX + code, { debug: 0 }) : new Peer({ debug: 0 });
  type Conn = ReturnType<typeof peer.connect>;
  let conn: Conn | null = null;
  let bestOf = mode.bestOf;
  let round = 1;
  let score: [number, number] = [0, 0];
  let over = false;
  let leftTimer: ReturnType<typeof setTimeout> | undefined;
  let rematchMine = false;
  let rematchTheirs = false;
  // Per-round commit-reveal state
  let mine: { move: Move; nonce: string; hash: string } | null = null;
  let theirHash: string | null = null;
  let theirReveal: { move: Move; nonce: string } | null = null;
  let revealed = false;

  const send = (m: Msg) => conn?.open && conn.send(m);

  const resetRound = () => {
    mine = null;
    theirHash = null;
    theirReveal = null;
    revealed = false;
  };

  const tryReveal = () => {
    if (mine && theirHash && !revealed) {
      revealed = true;
      send({ t: 'reveal', round, move: mine.move, nonce: mine.nonce });
    }
  };

  const trySettle = async () => {
    if (!mine || !theirReveal || !theirHash) return;
    const check = await sha256(`${round}:${theirReveal.move}:${theirReveal.nonce}`);
    if (check !== theirHash) {
      ev.error('Opponent’s reveal did not match their commitment — round void.');
      resetRound();
      return;
    }
    const outcome = judge(mine.move, theirReveal.move);
    if (outcome === 'win') score[0]++;
    if (outcome === 'lose') score[1]++;
    const need = Math.ceil(bestOf / 2);
    const matchOver = score[0] >= need || score[1] >= need;
    ev.round({ round, you: mine.move, opp: theirReveal.move, outcome, score: [...score] as [number, number], matchOver });
    round++;
    if (matchOver) over = true;
    resetRound();
  };

  const startMatch = (rematch = false) => {
    score = [0, 0];
    round = 1;
    over = false;
    rematchMine = rematchTheirs = false;
    resetRound();
    ev.start({ code, bestOf, rematch });
  };

  const wire = (c: Conn) => {
    conn = c;
    c.on('open', () => {
      clearTimeout(leftTimer);
      if (mode.type === 'create') {
        send({ t: 'hello', bestOf, v: 2 });
        startMatch();
      }
    });
    c.on('data', (raw) => {
      const m = raw as Msg;
      if (!m || typeof m !== 'object') return;
      if (m.t === 'hello') {
        bestOf = [1, 3, 5].includes(m.bestOf) ? m.bestOf : 3;
        startMatch();
      } else if (m.t === 'commit' && m.round === round && !theirHash && typeof m.hash === 'string') {
        theirHash = m.hash;
        ev.opponentChose();
        tryReveal();
      } else if (m.t === 'reveal' && m.round === round && isMove(m.move) && typeof m.nonce === 'string') {
        theirReveal = { move: m.move, nonce: m.nonce };
        void trySettle();
      } else if (m.t === 'rematch') {
        rematchTheirs = true;
        if (rematchMine) startMatch(true);
        else ev.rematchRequested();
      } else if (m.t === 'bye') {
        if (!over) ev.forfeit();
        over = true;
      }
    });
    c.on('close', () => {
      if (over) return;
      ev.opponentLeft(30_000);
      leftTimer = setTimeout(() => {
        over = true;
        ev.forfeit();
      }, 30_000);
    });
  };

  await new Promise<void>((resolve, reject) => {
    peer.on('open', () => resolve());
    peer.on('error', (e: { type?: string; message?: string }) => {
      if (e.type === 'unavailable-id') reject(new Error('That room code is taken — try again.'));
      else if (e.type === 'peer-unavailable') ev.error('No room with that code (or the host closed it).');
      else if (e.type === 'network' || e.type === 'server-error') ev.error('Lost connection to the matchmaking broker.');
      else reject(new Error(e.message ?? 'Connection failed'));
    });
  });

  if (mode.type === 'create') {
    ev.waiting(code);
    peer.on('connection', (c) => {
      if (conn?.open) {
        c.on('open', () => c.close()); // room full
        return;
      }
      wire(c);
    });
  } else {
    ev.status('Connecting to host…');
    wire(peer.connect(PEER_PREFIX + code, { reliable: true }));
  }

  return {
    kind: 'p2p',
    async choose(move) {
      if (mine || over) return;
      const nonce = crypto.randomUUID();
      const hash = await sha256(`${round}:${move}:${nonce}`);
      mine = { move, nonce, hash };
      send({ t: 'commit', round, hash });
      tryReveal();
      void trySettle();
    },
    rematch() {
      rematchMine = true;
      send({ t: 'rematch' });
      if (rematchTheirs) startMatch(true);
    },
    leave() {
      send({ t: 'bye' });
      setTimeout(() => peer.destroy(), 100);
    },
  };
}
