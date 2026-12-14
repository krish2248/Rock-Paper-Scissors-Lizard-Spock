import './kit/arcade.css';
import './styles.css';
import { mountHubBar, initTheme, setTheme, sfx, tone, noise, toast, store, reportProgress, prefersReducedMotion, ads } from './kit/kit';
import { MOVES, KEYS, BEATS, type Move, type Outcome, judge, explain } from './rules';
import { PatternBot, PREDICTORS, type Decision } from './bot';
import { chiSquareUniform, counts, randomnessReport, fmtP } from './stats';
import { Hand, gestureIcon } from './hand';
import { SERVER_URL, serverSession, peerSession, type OnlineSession, type OnlineEvents, type RoundResult } from './net/online';
import { submitSession, globalStats } from './telemetry';

const GAME = 'rpsls';
// Dark is the default; a saved theme this game no longer offers (Neon, Terminal) falls back to it.
const THEME_IDS = ['dark', 'lcars', 'light', 'paper'];
if (!THEME_IDS.includes(initTheme(GAME, 'dark'))) setTheme(GAME, 'dark');
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

mountHubBar($('app'), {
  gameId: GAME,
  title: 'RPSLS',
  extraThemes: [
    { id: 'dark', label: 'Dark' },
    { id: 'lcars', label: 'Starship (LCARS-style)' },
  ],
  hideHubThemes: ['neon', 'terminal'],
});

// ---------------------------------------------------------------- state
type Mode = 'bot' | 'online';
let mode: Mode = 'bot';
let busy = false;
let bot = new PatternBot();
let session = { wins: 0, losses: 0, draws: 0 };
let online: OnlineSession | null = null;
let onlineLocked = false; // chose this round, waiting for opponent
let decision: Decision | null = null;
const lifetime = store.get(`${GAME}:lifetime`, { rounds: 0, wins: 0, losses: 0, draws: 0, bestRandomness: 0 });

const handYou = new Hand(false, 'Your hand');
const handOpp = new Hand(true, "Opponent's hand");
$('hand-you').append(handYou.el);
$('hand-opp').append(handOpp.el);

// ---------------------------------------------------------------- move buttons
const keyOf: Record<Move, string> = { rock: 'R', paper: 'P', scissors: 'S', lizard: 'L', spock: 'K' };
const movesEl = $('moves');
for (const m of MOVES) {
  const b = document.createElement('button');
  b.className = 'move';
  b.dataset.move = m;
  b.setAttribute('aria-keyshortcuts', keyOf[m]);
  b.append(gestureIcon(m));
  const label = document.createElement('span');
  label.innerHTML = `${m}<kbd aria-hidden="true">${keyOf[m]}</kbd>`;
  b.append(label);
  b.addEventListener('click', () => play(m));
  b.addEventListener('pointerenter', () => {
    if (!busy) {
      sfx.hover();
      void handYou.set(m, 180);
    }
  });
  b.addEventListener('pointerleave', () => !busy && !onlineLocked && void handYou.set('idle', 180));
  movesEl.append(b);
}

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.ctrlKey || e.metaKey || e.altKey) return;
  const m = KEYS[e.key.toLowerCase()];
  if (m) {
    e.preventDefault();
    play(m);
  }
});

// ---------------------------------------------------------------- sounds
const sounds = {
  beat: (i: number) => tone({ freq: 520 + i * 90, dur: 0.06, type: 'square', gain: 0.07 }),
  reveal: () => {
    noise({ dur: 0.45, gain: 0.18, freq: 2500, q: 6, slideTo: 6000 });
    tone({ freq: 1760, dur: 0.4, type: 'sine', gain: 0.05, slideTo: 2640 });
  },
};

// ---------------------------------------------------------------- round flow
async function countdown(): Promise<void> {
  const cd = $('countdown');
  if (prefersReducedMotion()) return;
  const words = ['Rock…', 'Paper…', 'Scissors…', 'Lizard…', 'Spock!'];
  document.body.classList.add('shaking');
  for (let i = 0; i < words.length; i++) {
    cd.textContent = words[i];
    cd.classList.remove('beat');
    void cd.offsetWidth;
    cd.classList.add('beat');
    sounds.beat(i);
    await new Promise((r) => setTimeout(r, 120));
  }
  document.body.classList.remove('shaking');
  cd.textContent = '';
}

async function reveal(you: Move, opp: Move, outcome: Outcome): Promise<void> {
  sounds.reveal();
  document.querySelectorAll('.hand-slot').forEach((s) => {
    s.classList.remove('beam');
    void (s as HTMLElement).offsetWidth;
    s.classList.add('beam');
  });
  await Promise.all([handYou.set(you), handOpp.set(opp)]);
  const v = $('verdict');
  v.className = `verdict verdict-${outcome}`;
  v.innerHTML = `<strong>${outcome === 'win' ? 'You win' : outcome === 'lose' ? 'You lose' : 'Draw'}</strong> — ${explain(you, opp)}`;
  $('hand-you').dataset.result = outcome;
  $('hand-opp').dataset.result = outcome === 'win' ? 'lose' : outcome === 'lose' ? 'win' : 'draw';
  if (outcome === 'win') sfx.win();
  else if (outcome === 'lose') sfx.lose();
  else sfx.draw();
}

function setScore(s: [number, number]): void {
  for (const [id, val] of [['score-you', s[0]], ['score-opp', s[1]]] as const) {
    const el = $(id);
    if (el.textContent !== String(val)) {
      el.textContent = String(val);
      el.classList.remove('bump');
      void el.offsetWidth;
      el.classList.add('bump');
    }
  }
}

async function play(move: Move): Promise<void> {
  if (busy) return;
  if (mode === 'online') return playOnline(move);
  busy = true;
  document.body.dataset.busy = '1';
  sfx.click();
  markChosen(move);
  decision = bot.decide();
  await Promise.all([handYou.set('rock', 120), handOpp.set('rock', 120)]);
  await countdown();
  const outcome = judge(move, decision.move);
  bot.observe(move, decision.move);
  await reveal(move, decision.move, outcome);
  if (outcome === 'win') session.wins++, lifetime.wins++;
  else if (outcome === 'lose') session.losses++, lifetime.losses++;
  else session.draws++, lifetime.draws++;
  lifetime.rounds++;
  setScore([session.wins, session.losses]);
  pushHistory(move, decision.move, outcome);
  renderInsight(decision, move);
  renderSession();
  store.set(`${GAME}:lifetime`, lifetime);
  if (bot.history.length % 30 === 0) {
    void submitSession({ rounds: bot.history.length, bot_wins: session.losses, player_wins: session.wins, draws: session.draws, bot_hit_rate: bot.accuracy });
    void ads.showMidgame(); // portal builds only; no-op on GitHub Pages
  }
  busy = false;
  delete document.body.dataset.busy;
  markChosen(null);
}

function markChosen(m: Move | null): void {
  movesEl.querySelectorAll<HTMLButtonElement>('.move').forEach((b) => b.classList.toggle('chosen', b.dataset.move === m));
}

function pushHistory(you: Move, opp: Move, outcome: Outcome): void {
  const li = document.createElement('li');
  li.className = `h-${outcome}`;
  li.title = explain(you, opp);
  li.append(gestureIcon(you));
  const s = document.createElement('span');
  s.textContent = outcome === 'win' ? 'W' : outcome === 'lose' ? 'L' : 'D';
  li.append(s, gestureIcon(opp));
  const list = $('history');
  list.prepend(li);
  while (list.children.length > 14) list.lastElementChild?.remove();
}

// ---------------------------------------------------------------- insight panel
const COLORS = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)'];
const legend = $('pred-legend');
PREDICTORS.forEach((p, i) => {
  const li = document.createElement('li');
  li.innerHTML = `<i style="background:${COLORS[i]}"></i><span>${p.label}</span><b class="tabular" data-acc="${p.id}">–</b>`;
  li.title = `Predicts by: ${p.describe}`;
  legend.append(li);
});

function renderInsight(d: Decision | null, actual?: Move): void {
  const n = bot.history.length;
  const pred = $('prediction');
  if (d && n > 3) {
    const active = PREDICTORS.find((p) => p.id === d.predictorId)!;
    const right = actual === d.predicted;
    pred.innerHTML = d.random
      ? `This round the bot played at random (it does that ~8% of the time so it can't be read back). It still guessed <b>${d.predicted}</b>${actual ? (right ? ' — and was right.' : '.') : '.'}`
      : `The bot predicted you'd play <b>${d.predicted}</b> (${Math.round(d.confidence * 100)}% sure, using “${active.label}”)${actual ? (right ? ' — <b class="hit">correct</b>.' : ' — <b class="miss">wrong</b>.') : '.'} Overall it has read you right <b class="tabular">${Math.round(bot.accuracy * 100)}%</b> of the time over ${n} rounds (chance: 20%).`;
  } else {
    pred.textContent = `Warming up — ${Math.max(0, 4 - n)} more round${4 - n === 1 ? '' : 's'} before the bot starts guessing out loud.`;
  }
  drawChart();
  renderDistribution();
  bot.scores.forEach((s) => {
    const el = legend.querySelector(`[data-acc="${s.id}"]`);
    if (el) el.textContent = s.total ? `${Math.round((s.hits / s.total) * 100)}%` : '–';
  });
  renderRandomness();
}

function drawChart(): void {
  const c = $<HTMLCanvasElement>('pred-chart');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = c.clientWidth || 420;
  const h = c.clientHeight || 180;
  if (c.width !== w * dpr) (c.width = w * dpr), (c.height = h * dpr);
  const g = c.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const css = getComputedStyle(document.documentElement);
  const pad = { l: 28, r: 6, t: 8, b: 18 };
  const iw = w - pad.l - pad.r;
  const ih = h - pad.t - pad.b;
  g.font = '11px ' + css.getPropertyValue('--font-text');
  g.fillStyle = css.getPropertyValue('--text-3');
  g.strokeStyle = css.getPropertyValue('--line');
  g.lineWidth = 1;
  [0, 0.2, 0.5, 1].forEach((v) => {
    const y = pad.t + ih * (1 - v);
    g.beginPath();
    g.setLineDash(v === 0.2 ? [4, 4] : []);
    g.moveTo(pad.l, y);
    g.lineTo(w - pad.r, y);
    g.stroke();
    g.fillText(`${v * 100}%`, 0, y + 4);
  });
  g.setLineDash([]);
  g.fillText('chance', w - pad.r - 40, pad.t + ih * 0.8 - 4);
  const traces = bot.scores.map((s) => s.trace.slice(-60));
  const len = Math.max(2, ...traces.map((t) => t.length));
  traces.forEach((t, i) => {
    if (t.length < 2) return;
    g.strokeStyle = css.getPropertyValue(`--c${i + 1}`).trim() || '#888';
    g.lineWidth = decision?.predictorId === bot.scores[i].id ? 2.6 : 1.4;
    g.beginPath();
    t.forEach((v, j) => {
      const x = pad.l + (iw * (j + (len - t.length))) / (len - 1);
      const y = pad.t + ih * (1 - v);
      j ? g.lineTo(x, y) : g.moveTo(x, y);
    });
    g.stroke();
  });
}

function renderDistribution(): void {
  const moves = bot.history.map((r) => r.player);
  const c = counts(moves);
  const n = moves.length;
  const max = Math.max(0.2, ...c.map((x) => (n ? x / n : 0)));
  const el = $('dist');
  el.innerHTML = MOVES.map((m, i) => {
    const share = n ? c[i] / n : 0;
    return `<div class="bar-row"><span>${m}</span><div class="bar"><i style="width:${(share / max) * 100}%"></i><b class="uniform" style="left:${(0.2 / max) * 100}%"></b></div><span class="tabular">${n ? Math.round(share * 100) : 0}%</span></div>`;
  }).join('');
  const chi = chiSquareUniform(moves);
  $('chi').textContent =
    n < 10
      ? 'The dashed mark is 20% — what a perfectly random player converges to. A test needs at least 10 rounds.'
      : `χ²(4) = ${chi.chi2.toFixed(2)}, p = ${fmtP(chi.p)} — ${chi.p < 0.05 ? 'your mix is unlikely to come from a random player.' : 'no evidence against randomness in your mix (but the order of your moves can still give you away).'}`;
}

function renderRandomness(): void {
  const n = bot.history.length;
  const box = $('randomness');
  if (n < 30) {
    box.hidden = n < 10;
    box.innerHTML = `<p class="fineprint">Randomness score unlocks after 30 rounds (${n}/30).</p>`;
    return;
  }
  const r = randomnessReport(bot.history, bot.accuracy);
  if (r.score > lifetime.bestRandomness) {
    lifetime.bestRandomness = r.score;
    reportProgress(GAME, { best: `Randomness ${r.score}/100` });
  }
  box.hidden = false;
  box.innerHTML = `
    <div class="rscore"><svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15.9" class="ring-bg"/><circle cx="18" cy="18" r="15.9" class="ring" style="stroke-dasharray:${r.score} 100"/></svg><b class="tabular">${r.score}</b><span>/ 100</span></div>
    <div><h3>Your randomness score</h3><ul>${r.lines.map((l) => `<li>${l}</li>`).join('')}</ul>
    <p class="fineprint">Based on ${n} rounds. With fewer than ~100 rounds the score moves a lot — keep playing for a steadier number.</p></div>`;
}

function renderSession(): void {
  const n = session.wins + session.losses + session.draws;
  const rate = n ? Math.round((session.wins / Math.max(1, session.wins + session.losses)) * 100) : 0;
  $('session-stats').innerHTML = `
    <div><dt>Rounds</dt><dd>${n}</dd></div><div><dt>You won</dt><dd>${session.wins}</dd></div>
    <div><dt>Bot won</dt><dd>${session.losses}</dd></div><div><dt>Draws</dt><dd>${session.draws}</dd></div>
    <div><dt>Your win share</dt><dd>${n ? rate + '%' : '–'}</dd></div><div><dt>All-time rounds</dt><dd>${lifetime.rounds}</dd></div>`;
  reportProgress(GAME, { played: lifetime.rounds });
}

$('insight-toggle').addEventListener('click', () => {
  const body = $('insight-body');
  body.hidden = !body.hidden;
  $('insight-toggle').textContent = body.hidden ? 'Show' : 'Hide';
  $('insight-toggle').setAttribute('aria-expanded', String(!body.hidden));
  store.set(`${GAME}:insight`, !body.hidden);
});
if (!store.get<boolean>(`${GAME}:insight`, true)) $('insight-toggle').click();

$('reset-bot').addEventListener('click', () => {
  bot = new PatternBot();
  session = { wins: 0, losses: 0, draws: 0 };
  setScore([0, 0]);
  $('history').innerHTML = '';
  renderInsight(null);
  renderSession();
  toast('The bot forgot everything about you.');
});

window.addEventListener('pagehide', () => {
  if (bot.history.length >= 10 && bot.history.length % 30 !== 0)
    void submitSession({ rounds: bot.history.length, bot_wins: session.losses, player_wins: session.wins, draws: session.draws, bot_hit_rate: bot.accuracy });
});

void globalStats().then((g) => {
  if (!g) return;
  const el = $('global-stat');
  el.hidden = false;
  el.textContent = `Across ${g.sessions.toLocaleString()} anonymous sessions, the bot won ${Math.round(g.botWinRate * 100)}% of decided rounds and guessed the next move ${Math.round(g.hitRate * 100)}% of the time.`;
});

// ---------------------------------------------------------------- rules modal
$('rules-btn').addEventListener('click', () => {
  const back = document.createElement('div');
  back.className = 'modal-backdrop';
  const pts = MOVES.map((_, i) => {
    const a = (-90 + i * 72) * (Math.PI / 180);
    return [150 + 105 * Math.cos(a), 150 + 105 * Math.sin(a)];
  });
  const order: Move[] = ['scissors', 'paper', 'rock', 'lizard', 'spock'];
  const P = (m: Move) => pts[order.indexOf(m)];
  const arrows = order
    .flatMap((w) =>
      (Object.keys(BEATS[w]) as Move[]).map((l) => {
        const [x1, y1] = P(w);
        const [x2, y2] = P(l);
        const k = 30 / Math.hypot(x2 - x1, y2 - y1);
        return `<line x1="${x1 + (x2 - x1) * k}" y1="${y1 + (y2 - y1) * k}" x2="${x2 - (x2 - x1) * k}" y2="${y2 - (y2 - y1) * k}" marker-end="url(#ah)"/>`;
      }),
    )
    .join('');
  back.innerHTML = `<div class="modal card" role="dialog" aria-modal="true" aria-labelledby="rules-title">
    <h2 id="rules-title">Rules</h2>
    <svg class="rules-diagram" viewBox="0 0 300 300" role="img" aria-label="Each gesture points to the two gestures it beats">
      <defs><marker id="ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="currentColor"/></marker></defs>
      <g class="arrows">${arrows}</g>
      ${order.map((m) => `<g transform="translate(${P(m)[0]} ${P(m)[1]})"><circle r="27" class="node"/><text y="4" text-anchor="middle">${m}</text></g>`).join('')}
    </svg>
    <ul class="rule-list">${order.map((w) => `<li><b>${w}</b> ${Object.entries(BEATS[w]).map(([l, v]) => `${v} ${l}`).join(' and ')}</li>`).join('')}</ul>
    <button class="btn btn-primary" autofocus>Got it</button></div>`;
  const close = () => back.remove();
  back.addEventListener('click', (e) => (e.target === back || (e.target as HTMLElement).closest('button')) && close());
  back.addEventListener('keydown', (e) => e.key === 'Escape' && close());
  document.body.append(back);
  back.querySelector('button')?.focus();
});

// ---------------------------------------------------------------- modes
document.querySelectorAll<HTMLButtonElement>('.mode-tab').forEach((b) =>
  b.addEventListener('click', () => setMode(b.dataset.mode as Mode)),
);

function setMode(m: Mode): void {
  if (m === mode) return;
  sfx.click();
  mode = m;
  document.querySelectorAll<HTMLButtonElement>('.mode-tab').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
  $('online').hidden = m !== 'online';
  $('insight').hidden = m !== 'bot';
  document.querySelector<HTMLElement>('.session')!.hidden = m !== 'bot';
  $('opp-name').textContent = m === 'bot' ? 'Bot' : 'Opponent';
  void handYou.set('idle');
  void handOpp.set('idle');
  if (m === 'bot') {
    online?.leave();
    online = null;
    resetOnlineUi();
    setScore([session.wins, session.losses]);
    $('verdict').textContent = 'Pick a move. Keys: R P S L K';
    $('status').textContent = '';
  } else {
    setScore([0, 0]);
    $('verdict').textContent = 'Create a room or join one with a code.';
  }
  movesEl.classList.toggle('locked', m === 'online' && !online);
}

// ---------------------------------------------------------------- online
$('quick-match').hidden = !SERVER_URL;
$('net-kind').textContent = SERVER_URL
  ? 'Connected via the game server. Moves are revealed only after both players choose.'
  : 'Peer-to-peer: your browsers talk directly. Each move is sent as a SHA-256 commitment first and only revealed after both players have committed — nobody can peek.';

const statusEl = $('status');
const events: OnlineEvents = {
  status: (t) => (statusEl.textContent = t),
  waiting: (code) => {
    showRoom(code);
    statusEl.textContent = 'Waiting for your opponent to join…';
  },
  start: ({ bestOf, rematch }) => {
    onlineLocked = false;
    busy = false;
    setScore([0, 0]);
    movesEl.classList.remove('locked');
    $('online-actions').hidden = false;
    ($('rematch') as HTMLButtonElement).hidden = true;
    statusEl.textContent = `${rematch ? 'Rematch! ' : 'Opponent connected. '}${bestOf === 1 ? 'Single round' : `Best of ${bestOf}`} — choose your move.`;
    $('verdict').textContent = 'Your move.';
    sfx.win();
  },
  opponentChose: () => {
    statusEl.textContent = onlineLocked ? 'Both chose — revealing…' : 'Opponent has chosen. Your turn!';
    $('hand-opp').classList.add('ready');
  },
  round: async (r: RoundResult) => {
    await Promise.all([handYou.set('rock', 120), handOpp.set('rock', 120)]);
    await countdown();
    await reveal(r.you, r.opp, r.outcome);
    setScore(r.score);
    $('hand-opp').classList.remove('ready');
    onlineLocked = false;
    busy = false;
    markChosen(null);
    if (r.matchOver) {
      const won = r.score[0] > r.score[1];
      statusEl.textContent = won ? `You won the match ${r.score[0]}–${r.score[1]}!` : `Opponent won the match ${r.score[1]}–${r.score[0]}.`;
      movesEl.classList.add('locked');
      ($('rematch') as HTMLButtonElement).hidden = false;
      reportProgress(GAME, {});
    } else statusEl.textContent = `Round ${r.round + 1} — choose.`;
  },
  opponentLeft: (ms) => (statusEl.textContent = `Opponent disconnected — they forfeit in ${Math.round(ms / 1000)} s unless they come back.`),
  opponentBack: () => (statusEl.textContent = 'Opponent is back.'),
  forfeit: () => {
    statusEl.textContent = 'Opponent left — you win by forfeit.';
    movesEl.classList.add('locked');
    sfx.win();
  },
  rematchRequested: () => {
    statusEl.textContent = 'Opponent wants a rematch.';
    ($('rematch') as HTMLButtonElement).hidden = false;
  },
  error: (msg) => {
    toast(msg, 4000);
    statusEl.textContent = msg;
  },
};

function showRoom(code: string): void {
  $('room-info').hidden = false;
  $('room-code-out').textContent = code;
  const link = new URL(location.href);
  link.search = `?room=${code}`;
  link.hash = '';
  ($('room-link') as HTMLInputElement).value = link.toString();
}

function resetOnlineUi(): void {
  $('room-info').hidden = true;
  $('online-actions').hidden = true;
  onlineLocked = false;
  history.replaceState(null, '', location.pathname);
}

async function connect(type: 'create' | 'join' | 'queue', code?: string): Promise<void> {
  online?.leave();
  online = null;
  resetOnlineUi();
  const bestOf = Number(($('bestof') as HTMLSelectElement).value);
  statusEl.textContent = 'Connecting…';
  try {
    online = SERVER_URL ? await serverSession({ type, code, bestOf }, events) : await peerSession({ type: type === 'queue' ? 'create' : type, code, bestOf }, events);
    if (type === 'join' && code) showRoom(code.toUpperCase());
  } catch (e) {
    events.error((e as Error).message);
  }
}

$('create-room').addEventListener('click', () => void connect('create'));
$('quick-match').addEventListener('click', () => void connect('queue'));
$('join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = ($('room-code') as HTMLInputElement).value.trim().toUpperCase();
  if (code.length !== 5) return toast('Room codes have 5 characters.');
  void connect('join', code);
});
$('copy-link').addEventListener('click', async () => {
  const v = ($('room-link') as HTMLInputElement).value;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'Play RPSLS with me', url: v });
    else {
      await navigator.clipboard.writeText(v);
      toast('Link copied');
    }
  } catch {
    /* cancelled */
  }
});
$('rematch').addEventListener('click', () => {
  online?.rematch();
  statusEl.textContent = 'Rematch requested — waiting for opponent…';
  ($('rematch') as HTMLButtonElement).hidden = true;
});
$('leave').addEventListener('click', () => {
  online?.leave();
  online = null;
  resetOnlineUi();
  movesEl.classList.add('locked');
  statusEl.textContent = 'You left the room.';
});

function playOnline(move: Move): void {
  if (!online || onlineLocked || movesEl.classList.contains('locked')) {
    if (!online) toast('Create or join a room first.');
    return;
  }
  onlineLocked = true;
  busy = true;
  sfx.click();
  markChosen(move);
  void handYou.set(move, 200);
  online.choose(move);
  statusEl.textContent = 'Locked in. Waiting for opponent…';
}

// Deep link: ?room=CODE joins straight away.
const roomParam = new URLSearchParams(location.search).get('room');
if (roomParam && /^[A-Z0-9]{5}$/i.test(roomParam)) {
  setMode('online');
  ($('room-code') as HTMLInputElement).value = roomParam.toUpperCase();
  void connect('join', roomParam);
}

renderInsight(null);
renderSession();
window.addEventListener('resize', () => drawChart());
