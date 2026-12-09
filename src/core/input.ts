import { pressed, type Action } from './keys';
import { coarsePointer } from './quality';
import { settings } from './settings';

export interface InputState {
  steer: number;
  throttle: number;
  handbrake: boolean;
  jump: boolean;
  sprint: boolean;
  lookX: number;
  lookY: number;
  action: boolean;
  horn: boolean;
  punch: boolean;
  siren: boolean;
  view: boolean; // one-shot
  tap: { x: number; y: number; w: number; h: number } | null; // px within the canvas, and its size
}

const DEADZONE = 0.15;
const dead = (v: number) => (Math.abs(v) < DEADZONE ? 0 : (v - Math.sign(v) * DEADZONE) / (1 - DEADZONE));
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));
const CLICK_SLOP = 6; // px; less is a punch click, not a look drag
const HOLD = 250; // ms
const HOLD_SLOP = 16; // px
export const gesture = (moved: number, ms: number): 'tap' | 'hold' | null => (moved >= HOLD_SLOP ? null : ms < HOLD ? 'tap' : 'hold');

export class Input {
  readonly touch = coarsePointer();
  private keys = new Set<string>();
  private actionQueued = false;
  private jumpQueued = false;
  private punchQueued = false;
  private sirenQueued = false;
  private viewQueued = false;
  private tapQueued: InputState['tap'] = null;
  private actionButton: HTMLButtonElement | null = null;
  private jumpButton: HTMLButtonElement | null = null;
  private look = { x: 0, y: 0 };
  private drag: { id: number; x: number; y: number; x0: number; y0: number; moved: number; t0: number; ts: number; touch: boolean } | null = null;
  private stick: { id: number | null; x: number; y: number; cx: number; cy: number } = { id: null, x: 0, y: 0, cx: 0, cy: 0 };
  private padActionHeld = false;
  private padJumpHeld = false;
  private padPunchHeld = false;
  private padSirenHeld = false;
  private padViewHeld = false;

  constructor(private canvas: HTMLCanvasElement) {
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (pressed('handbrake', e.code)) this.jumpQueued = true;
      if (pressed('use', e.code)) this.actionQueued = true;
      if (pressed('punch', e.code)) this.punchQueued = true;
      if (pressed('siren', e.code)) this.sirenQueued = true;
      if (pressed('view', e.code)) this.viewQueued = true;
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => {
      this.keys.clear();
      this.jumpQueued = false;
      this.drag = null;
    });

    canvas.addEventListener('pointerdown', (e) => {
      if (this.drag) return;
      const { clientX: x, clientY: y } = e;
      this.drag = { id: e.pointerId, x, y, x0: x, y0: y, moved: 0, t0: performance.now(), ts: e.timeStamp, touch: e.pointerType !== 'mouse' };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (this.drag?.id !== e.pointerId) return;
      const scale = e.pointerType === 'touch' ? 0.008 : 0.005;
      this.look.x += (e.clientX - this.drag.x) * scale;
      this.look.y += (e.clientY - this.drag.y) * scale;
      this.drag.moved = Math.max(this.drag.moved, Math.hypot(e.clientX - this.drag.x0, e.clientY - this.drag.y0));
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
    });
    const endDrag = (e: PointerEvent) => {
      if (this.drag?.id === e.pointerId) this.drag = null;
    };
    canvas.addEventListener('pointerup', (e) => {
      const d = this.drag;
      if (d?.id === e.pointerId && e.button === 0) {
        if (!d.touch) this.punchQueued ||= d.moved < CLICK_SLOP;
        else if (gesture(d.moved, e.timeStamp - d.ts) === 'tap') {
          const r = canvas.getBoundingClientRect();
          this.tapQueued = { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
        }
      }
      endDrag(e);
    });
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('lostpointercapture', endDrag);

    if (this.touch) this.createTouchControls();
  }

  sample(): InputState {
    const k = (action: Action) => {
      for (const code of this.keys) if (pressed(action, code)) return true;
      return false;
    };
    let steer = (k('right') ? 1 : 0) - (k('left') ? 1 : 0);
    let throttle = (k('forward') ? 1 : 0) - (k('back') ? 1 : 0);
    let handbrake = k('handbrake');
    let padJumpHeld = false;
    let sprint = k('sprint');
    let lookX = this.look.x;
    let lookY = this.look.y;
    let action = this.actionQueued;
    let horn = k('horn');
    let punch = this.punchQueued;
    let siren = this.sirenQueued;
    let view = this.viewQueued;
    const tap = this.tapQueued;

    for (const pad of navigator.getGamepads?.() ?? []) {
      if (!pad || pad.mapping !== 'standard') continue;
      // On foot, A sprints and RB jumps. Both brake in vehicles.
      const b = (i: number) => pad.buttons[i]?.value ?? 0;
      steer += dead(pad.axes[0] ?? 0);
      throttle += b(7) - b(6) - dead(pad.axes[1] ?? 0);
      lookX += dead(pad.axes[2] ?? 0) * 0.05;
      lookY += dead(pad.axes[3] ?? 0) * 0.04;
      const rb = b(5) > 0.5;
      handbrake ||= rb || b(0) > 0.5;
      padJumpHeld ||= rb;
      horn ||= b(10) > 0.5;
      sprint ||= b(0) > 0.5;
      const actionHeld = b(3) > 0.5 || b(1) > 0.5;
      if (actionHeld && !this.padActionHeld) action = true;
      this.padActionHeld = actionHeld;
      const punchHeld = b(2) > 0.5;
      if (punchHeld && !this.padPunchHeld) punch = true;
      this.padPunchHeld = punchHeld;
      const sirenHeld = b(11) > 0.5;
      if (sirenHeld && !this.padSirenHeld) siren = true;
      this.padSirenHeld = sirenHeld;
      const viewHeld = b(12) > 0.5; // d-pad up
      if (viewHeld && !this.padViewHeld) view = true;
      this.padViewHeld = viewHeld;
    }

    if (this.stick.id !== null) {
      steer += this.stick.x;
      throttle -= this.stick.y;
      sprint ||= Math.hypot(this.stick.x, this.stick.y) > 0.95;
    }
    const d = this.drag;
    handbrake ||= !!d?.touch && throttle < 0.1 && gesture(d.moved, performance.now() - d.t0) === 'hold'; // not while accelerating: a resting thumb

    const jump = this.jumpQueued || (padJumpHeld && !this.padJumpHeld);
    this.padJumpHeld = padJumpHeld;
    this.look.x = this.look.y = 0;
    this.actionQueued = this.jumpQueued = this.punchQueued = this.sirenQueued = this.viewQueued = false;
    this.tapQueued = null;
    lookX *= settings.lookSpeed;
    lookY *= settings.lookSpeed * (settings.invertLook ? -1 : 1);
    return { steer: clamp1(steer), throttle: clamp1(throttle), handbrake, jump, sprint, lookX, lookY, action, horn, punch, siren, view, tap };
  }

  set actionLabel(text: string) {
    const b = this.actionButton;
    if (!b || b.textContent === text) return;
    b.textContent = text;
    b.hidden = !text;
  }

  set jumpAvailable(on: boolean) {
    if (this.jumpButton) this.jumpButton.hidden = !on;
  }

  private createTouchControls() {
    const root = document.createElement('div');
    root.id = 'touch';
    root.innerHTML = `
      <div class="stick" aria-hidden="true"><div class="knob"></div></div>
      <button class="action" type="button" hidden></button>
      <button class="jump" type="button" hidden>Jump</button>`;
    document.body.append(root);

    const stick = root.querySelector<HTMLDivElement>('.stick')!;
    const knob = root.querySelector<HTMLDivElement>('.knob')!;
    const radius = 50;
    const move = (t: Touch) => {
      let dx = t.clientX - this.stick.cx, dy = t.clientY - this.stick.cy;
      const len = Math.hypot(dx, dy);
      if (len > radius) {
        dx *= radius / len;
        dy *= radius / len;
      }
      this.stick.x = dx / radius;
      this.stick.y = dy / radius;
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
    };
    const ours = (e: TouchEvent) => [...e.changedTouches].find((t) => t.identifier === this.stick.id);
    // touch events + preventDefault: iOS Safari cancels pointer drags as page gestures
    const opts = { passive: false };
    stick.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (this.stick.id !== null) return;
      const t = e.changedTouches[0], rect = stick.getBoundingClientRect();
      this.stick = { id: t.identifier, x: 0, y: 0, cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
      move(t);
    }, opts);
    stick.addEventListener('touchmove', (e) => {
      e.preventDefault();
      const t = ours(e);
      if (t) move(t);
    }, opts);
    const release = (e: TouchEvent) => {
      if (!ours(e)) return;
      this.stick = { ...this.stick, id: null, x: 0, y: 0 };
      knob.style.transform = '';
    };
    stick.addEventListener('touchend', release);
    stick.addEventListener('touchcancel', release);

    this.actionButton = root.querySelector<HTMLButtonElement>('.action')!;
    this.actionButton.addEventListener('pointerdown', () => (this.actionQueued = true));
    const jump = this.jumpButton = root.querySelector<HTMLButtonElement>('.jump')!;
    jump.addEventListener('pointerdown', (e) => {
      if (e.button === 0) this.jumpQueued = true;
    });
    jump.addEventListener('keydown', (e) => {
      if (e.code !== 'Enter' && e.code !== 'Space') return;
      e.stopPropagation();
      if (e.repeat) e.preventDefault();
    });
    jump.addEventListener('click', (e) => {
      if (e.detail === 0) this.jumpQueued = true;
    });
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }
}
