// RPSLS online server — Socket.IO rooms with commit-reveal.
// The server holds each player's choice privately and only broadcasts once BOTH have chosen,
// so nobody can see the opponent's move early. Guests need no account or token.
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { createServer } from 'node:http';
import { Server } from 'socket.io';

const MOVES = ['rock', 'paper', 'scissors', 'lizard', 'spock'];
const BEATS = {
  scissors: ['paper', 'lizard'],
  paper: ['rock', 'spock'],
  rock: ['lizard', 'scissors'],
  lizard: ['spock', 'paper'],
  spock: ['scissors', 'rock'],
};
export const judge = (a, b) => (a === b ? 'draw' : BEATS[a].includes(b) ? 'win' : 'lose');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const makeCode = () => Array.from({ length: 5 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('');

export function createRpslsServer({ forfeitMs = 30_000, origins = process.env.ALLOWED_ORIGINS } = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false }));
  app.get('/healthz', (_req, res) => res.json({ ok: true, rooms: rooms.size, uptime: process.uptime() }));
  app.get('/', (_req, res) => res.type('text').send('RPSLS server — see /healthz'));

  const allowed = (origins ?? 'https://krish2248.github.io,http://localhost:5173,http://localhost:4173')
    .split(',')
    .map((s) => s.trim());
  const http = createServer(app);
  const io = new Server(http, {
    cors: { origin: allowed.includes('*') ? '*' : allowed, methods: ['GET', 'POST'] },
  });

  /** @type {Map<string, Room>} */
  const rooms = new Map();
  /** sessionId -> room code */
  const sessions = new Map();
  /** bestOf -> sessionId waiting in quick match */
  const queue = new Map();
  /** ip -> timestamps of room creations */
  const creations = new Map();

  const allowCreate = (ip) => {
    const now = Date.now();
    const list = (creations.get(ip) ?? []).filter((t) => now - t < 60_000);
    if (list.length >= 10) return false;
    list.push(now);
    creations.set(ip, list);
    return true;
  };

  class Room {
    constructor(code, bestOf) {
      this.code = code;
      this.bestOf = bestOf;
      this.players = []; // { sid, socket, choice, score, connected, forfeitTimer }
      this.round = 1;
      this.rematch = new Set();
      this.over = false;
    }
    seat(sid) {
      return this.players.findIndex((p) => p.sid === sid);
    }
    emitState() {
      this.players.forEach((p, i) => {
        p.socket?.emit('room', {
          code: this.code,
          seat: i,
          players: this.players.length,
          bestOf: this.bestOf,
          score: [p.score, this.players[1 - i]?.score ?? 0],
          round: this.round,
          youChose: p.choice != null,
          oppChose: this.players[1 - i]?.choice != null,
          oppConnected: this.players[1 - i]?.connected ?? false,
        });
      });
    }
  }

  const leave = (sid, reason = 'left') => {
    const code = sessions.get(sid);
    sessions.delete(sid);
    for (const [k, v] of queue) if (v === sid) queue.delete(k);
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    const i = room.seat(sid);
    if (i < 0) return;
    const [gone] = room.players.splice(i, 1);
    clearTimeout(gone.forfeitTimer);
    const other = room.players[0];
    if (other) {
      if (!room.over && room.players.length) other.socket?.emit('forfeit', { winner: 'you', reason });
      room.over = true;
      other.score = 0;
      other.choice = null;
    }
    if (room.players.length === 0) rooms.delete(code);
    else room.emitState();
  };

  const join = (socket, sid, room) => {
    if (room.players.length >= 2) return { ok: false, error: 'Room is full' };
    room.players.push({ sid, socket, choice: null, score: 0, connected: true, forfeitTimer: null });
    sessions.set(sid, room.code);
    socket.join(room.code);
    room.emitState();
    if (room.players.length === 2) room.players.forEach((p) => p.socket?.emit('start', { code: room.code }));
    return { ok: true, code: room.code };
  };

  const newRoom = (bestOf) => {
    let code;
    do code = makeCode();
    while (rooms.has(code));
    const room = new Room(code, [1, 3, 5].includes(bestOf) ? bestOf : 3);
    rooms.set(code, room);
    return room;
  };

  io.on('connection', (socket) => {
    const sid = String(socket.handshake.auth?.sessionId ?? socket.id).slice(0, 64);
    const ip = socket.handshake.headers['x-forwarded-for']?.split(',')[0] ?? socket.handshake.address;

    // Reconnect: re-bind this socket to an existing seat.
    const existing = sessions.get(sid) && rooms.get(sessions.get(sid));
    if (existing) {
      const p = existing.players[existing.seat(sid)];
      if (p) {
        clearTimeout(p.forfeitTimer);
        p.socket = socket;
        p.connected = true;
        socket.join(existing.code);
        existing.players.forEach((o) => o !== p && o.socket?.emit('opponent-back'));
        existing.emitState();
      }
    }

    socket.on('create', ({ bestOf } = {}, ack) => {
      if (typeof ack !== 'function') return;
      if (!allowCreate(ip)) return ack({ ok: false, error: 'Too many rooms created — wait a minute.' });
      leave(sid);
      ack(join(socket, sid, newRoom(Number(bestOf))));
    });

    socket.on('join', ({ code } = {}, ack) => {
      if (typeof ack !== 'function') return;
      const room = rooms.get(String(code ?? '').toUpperCase().trim());
      if (!room) return ack({ ok: false, error: 'No room with that code' });
      if (room.seat(sid) >= 0) return ack({ ok: true, code: room.code });
      leave(sid);
      ack(join(socket, sid, room));
    });

    socket.on('queue', ({ bestOf } = {}, ack) => {
      const bo = [1, 3, 5].includes(Number(bestOf)) ? Number(bestOf) : 3;
      leave(sid);
      const waiting = queue.get(bo);
      const waitingCode = waiting && sessions.get(waiting);
      if (waiting && waiting !== sid && waitingCode && rooms.get(waitingCode)?.players.length === 1) {
        queue.delete(bo);
        const res = join(socket, sid, rooms.get(waitingCode));
        return typeof ack === 'function' && ack({ ...res, matched: true });
      }
      if (!allowCreate(ip)) return typeof ack === 'function' && ack({ ok: false, error: 'Slow down a little.' });
      const room = newRoom(bo);
      const res = join(socket, sid, room);
      queue.set(bo, sid);
      if (typeof ack === 'function') ack({ ...res, matched: false });
    });

    socket.on('choose', ({ move } = {}) => {
      const room = rooms.get(sessions.get(sid));
      if (!room || room.over || room.players.length < 2 || !MOVES.includes(move)) return;
      const i = room.seat(sid);
      const me = room.players[i];
      const opp = room.players[1 - i];
      if (me.choice) return; // no changing your mind
      me.choice = move;
      // Commit: tell the opponent *that* you chose, never *what*.
      opp.socket?.emit('opponent-chose');
      room.emitState();
      if (opp.choice) {
        // Reveal: both choices are in.
        const a = room.players[0];
        const b = room.players[1];
        const outcome = judge(a.choice, b.choice);
        if (outcome === 'win') a.score++;
        if (outcome === 'lose') b.score++;
        const need = Math.ceil(room.bestOf / 2);
        const done = a.score >= need || b.score >= need;
        room.players.forEach((p, s) => {
          const o = room.players[1 - s];
          p.socket?.emit('round', {
            round: room.round,
            you: p.choice,
            opp: o.choice,
            outcome: judge(p.choice, o.choice),
            score: [p.score, o.score],
            matchOver: done,
          });
        });
        a.choice = b.choice = null;
        room.round++;
        if (done) room.over = true;
        room.emitState();
      }
    });

    socket.on('rematch', () => {
      const room = rooms.get(sessions.get(sid));
      if (!room || !room.over || room.players.length < 2) return;
      room.rematch.add(sid);
      const i = room.seat(sid);
      room.players[1 - i]?.socket?.emit('rematch-requested');
      if (room.rematch.size === 2) {
        room.rematch.clear();
        room.over = false;
        room.round = 1;
        room.players.forEach((p) => {
          p.score = 0;
          p.choice = null;
          p.socket?.emit('start', { code: room.code, rematch: true });
        });
        room.emitState();
      }
    });

    socket.on('leave', () => leave(sid));

    socket.on('disconnect', () => {
      const room = rooms.get(sessions.get(sid));
      if (!room) return leave(sid);
      const p = room.players[room.seat(sid)];
      if (!p || p.socket !== socket) return;
      p.connected = false;
      p.socket = null;
      room.players.forEach((o) => o !== p && o.socket?.emit('opponent-left', { forfeitInMs: forfeitMs }));
      p.forfeitTimer = setTimeout(() => leave(sid, 'disconnected'), forfeitMs);
    });
  });

  return { app, http, io, rooms };
}
