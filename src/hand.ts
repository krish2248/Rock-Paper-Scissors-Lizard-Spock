// A hand built from a palm + five finger capsules. Every gesture is a set of finger
// parameters, so switching gesture tweens the fingers — a true morph, not an image swap.
import type { Move } from './rules';
import { prefersReducedMotion } from './kit/kit';

interface Finger {
  x: number; // base x
  y: number; // base y
  len: number;
  ang: number; // degrees, 0 = straight up
}
type Pose = [Finger, Finger, Finger, Finger, Finger]; // index, middle, ring, pinky, thumb

const f = (x: number, y: number, len: number, ang: number): Finger => ({ x, y, len, ang });

const POSES: Record<Move | 'idle', Pose> = {
  idle: [f(43, 64, 14, 0), f(55, 63, 15, 0), f(67, 63, 14, 0), f(79, 65, 12, 0), f(38, 86, 22, 62)],
  rock: [f(43, 64, 13, 4), f(55, 63, 14, 2), f(67, 63, 13, -2), f(79, 65, 11, -4), f(38, 84, 24, 72)],
  paper: [f(43, 64, 40, -7), f(55, 63, 45, -2), f(67, 63, 42, 3), f(79, 65, 34, 9), f(36, 86, 30, -52)],
  scissors: [f(43, 64, 42, -16), f(55, 63, 45, 11), f(67, 63, 13, 0), f(79, 65, 11, 0), f(38, 84, 24, 70)],
  lizard: [f(45, 64, 34, 62), f(55, 63, 36, 64), f(65, 63, 35, 66), f(75, 65, 31, 68), f(37, 92, 34, 98)],
  spock: [f(42, 64, 40, -12), f(53, 63, 43, -9), f(69, 63, 41, 10), f(80, 65, 34, 13), f(36, 86, 30, -55)],
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeOutBack = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

export class Hand {
  el: SVGSVGElement;
  private fingers: SVGRectElement[] = [];
  private pose: Pose = POSES.idle.map((x) => ({ ...x })) as Pose;
  private raf = 0;
  current: Move | 'idle' = 'idle';

  constructor(mirror = false, label = 'hand') {
    const ns = 'http://www.w3.org/2000/svg';
    this.el = document.createElementNS(ns, 'svg');
    this.el.setAttribute('viewBox', '0 0 120 130');
    this.el.setAttribute('class', 'hand');
    this.el.setAttribute('role', 'img');
    this.el.setAttribute('aria-label', label);
    const g = document.createElementNS(ns, 'g');
    if (mirror) g.setAttribute('transform', 'translate(120 0) scale(-1 1)');
    this.el.append(g);
    const wrist = document.createElementNS(ns, 'rect');
    Object.entries({ x: 44, y: 98, width: 34, height: 32, rx: 8, class: 'hand-wrist' }).forEach(([k, v]) => wrist.setAttribute(k, String(v)));
    g.append(wrist);
    for (let i = 0; i < 5; i++) {
      const r = document.createElementNS(ns, 'rect');
      r.setAttribute('class', 'hand-finger');
      r.setAttribute('width', '12');
      r.setAttribute('x', '-6');
      r.setAttribute('rx', '6');
      g.append(r);
      this.fingers.push(r);
    }
    const palm = document.createElementNS(ns, 'rect');
    Object.entries({ x: 35, y: 58, width: 52, height: 46, rx: 15, class: 'hand-palm' }).forEach(([k, v]) => palm.setAttribute(k, String(v)));
    g.insertBefore(palm, this.fingers[4]); // thumb in front of palm
    this.paint();
  }

  private paint(): void {
    this.pose.forEach((p, i) => {
      const r = this.fingers[i];
      r.setAttribute('y', String(-p.len));
      r.setAttribute('height', String(Math.max(12, p.len)));
      r.setAttribute('transform', `translate(${p.x.toFixed(2)} ${p.y.toFixed(2)}) rotate(${p.ang.toFixed(2)})`);
    });
  }

  set(move: Move | 'idle', ms = 320): Promise<void> {
    this.current = move;
    cancelAnimationFrame(this.raf);
    const from = this.pose.map((x) => ({ ...x }));
    const to = POSES[move];
    if (prefersReducedMotion() || ms <= 0) {
      this.pose = to.map((x) => ({ ...x })) as Pose;
      this.paint();
      return Promise.resolve();
    }
    const t0 = performance.now();
    return new Promise((resolve) => {
      const step = (now: number) => {
        const t = Math.min(1, (now - t0) / ms);
        const e = easeOutBack(t);
        this.pose = from.map((a, i) => ({
          x: lerp(a.x, to[i].x, e),
          y: lerp(a.y, to[i].y, e),
          len: lerp(a.len, to[i].len, e),
          ang: lerp(a.ang, to[i].ang, e),
        })) as Pose;
        this.paint();
        if (t < 1) this.raf = requestAnimationFrame(step);
        else resolve();
      };
      this.raf = requestAnimationFrame(step);
    });
  }
}

/** Small static icon version of a gesture (for buttons and history). */
export function gestureIcon(move: Move): SVGSVGElement {
  const h = new Hand(false, move);
  h.set(move, 0);
  h.el.classList.add('hand-icon');
  h.el.setAttribute('aria-hidden', 'true');
  h.el.removeAttribute('role');
  return h.el;
}
