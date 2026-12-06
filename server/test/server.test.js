import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io as connect } from 'socket.io-client';
import { createRpslsServer, judge } from '../server.js';

let srv;
let url;
const clients = [];

before(async () => {
  srv = createRpslsServer({ forfeitMs: 300, origins: '*' });
  await new Promise((r) => srv.http.listen(0, r));
  url = `http://localhost:${srv.http.address().port}`;
});
after(() => {
  clients.forEach((c) => c.close());
  srv.io.close();
  srv.http.close();
});

const client = (sessionId) =>
  new Promise((resolve) => {
    const c = connect(url, { auth: { sessionId }, transports: ['websocket'], forceNew: true });
    clients.push(c);
    c.on('connect', () => resolve(c));
  });
const ack = (c, ev, data) => new Promise((r) => c.emit(ev, data, r));
const once = (c, ev) => new Promise((r) => c.once(ev, r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pair(prefix, bestOf = 3) {
  const a = await client(`${prefix}-a`);
  const b = await client(`${prefix}-b`);
  const { code } = await ack(a, 'create', { bestOf });
  const started = Promise.all([once(a, 'start'), once(b, 'start')]);
  const res = await ack(b, 'join', { code });
  assert.equal(res.ok, true);
  await started;
  return { a, b, code };
}

test('rules table covers all 25 pairs', () => {
  const moves = ['rock', 'paper', 'scissors', 'lizard', 'spock'];
  let wins = 0;
  for (const x of moves)
    for (const y of moves) {
      const o = judge(x, y);
      if (x === y) assert.equal(o, 'draw');
      else assert.equal(judge(y, x), o === 'win' ? 'lose' : 'win');
      if (o === 'win') wins++;
    }
  assert.equal(wins, 10);
});

test('opponent only learns THAT you chose, never WHAT, until both chose', async () => {
  const { a, b } = await pair('reveal');
  const seen = [];
  b.onAny((ev, payload) => seen.push([ev, JSON.stringify(payload ?? null)]));
  const chose = once(b, 'opponent-chose');
  a.emit('choose', { move: 'spock' });
  await chose;
  await sleep(50);
  assert.ok(!seen.some(([, p]) => p.includes('spock')), 'spock leaked before reveal');
  const round = once(b, 'round');
  b.emit('choose', { move: 'rock' });
  const r = await round;
  assert.deepEqual([r.you, r.opp, r.outcome], ['rock', 'spock', 'lose']);
});

test('two rooms in parallel do not interfere', async () => {
  const one = await pair('iso1');
  const two = await pair('iso2');
  const r1 = once(one.a, 'round');
  const r2 = once(two.a, 'round');
  one.a.emit('choose', { move: 'rock' });
  two.a.emit('choose', { move: 'paper' });
  one.b.emit('choose', { move: 'scissors' });
  two.b.emit('choose', { move: 'lizard' });
  const [x, y] = await Promise.all([r1, r2]);
  assert.deepEqual([x.you, x.opp, x.outcome], ['rock', 'scissors', 'win']);
  assert.deepEqual([y.you, y.opp, y.outcome], ['paper', 'lizard', 'lose']);
});

test('best of 3 ends after two wins and supports rematch', async () => {
  const { a, b } = await pair('bo3', 3);
  for (let i = 0; i < 2; i++) {
    const r = once(a, 'round');
    a.emit('choose', { move: 'rock' });
    b.emit('choose', { move: 'scissors' });
    const res = await r;
    assert.equal(res.matchOver, i === 1);
  }
  const restart = Promise.all([once(a, 'start'), once(b, 'start')]);
  a.emit('rematch');
  b.emit('rematch');
  const [s] = await restart;
  assert.equal(s.rematch, true);
});

test('a player who disconnects forfeits after the grace period', async () => {
  const { a, b } = await pair('forfeit');
  const left = once(a, 'opponent-left');
  const forfeit = once(a, 'forfeit');
  b.close();
  await left;
  const f = await forfeit;
  assert.equal(f.winner, 'you');
});

test('quick match pairs two waiting players', async () => {
  const a = await client('qm-a');
  const b = await client('qm-b');
  const first = await ack(a, 'queue', { bestOf: 5 });
  assert.equal(first.matched, false);
  const second = await ack(b, 'queue', { bestOf: 5 });
  assert.equal(second.matched, true);
  assert.equal(second.code, first.code);
});

test('invalid moves are ignored', async () => {
  const { a, b } = await pair('invalid');
  let chose = false;
  b.on('opponent-chose', () => (chose = true));
  a.emit('choose', { move: 'banana' });
  await sleep(80);
  assert.equal(chose, false);
});
