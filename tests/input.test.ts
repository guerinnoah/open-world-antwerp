import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Input, gesture } from '../src/core/input';

describe('touch gestures', () => {
  it('tells a tap from a hold by how long a still finger stays down', () => {
    expect(gesture(3, 120)).toBe('tap');
    expect(gesture(3, 400)).toBe('hold');
  });

  it('never treats a look swipe as a tap or hold, even one that came back', () => {
    expect(gesture(40, 120)).toBeNull();
    expect(gesture(40, 2000)).toBeNull();
  });
});

describe('jump input', () => {
  let events: EventTarget;

  beforeEach(() => {
    events = new EventTarget();
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal('addEventListener', events.addEventListener.bind(events));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('queues one jump per Space press and keeps the handbrake held', () => {
    const input = new Input(new EventTarget() as HTMLCanvasElement);
    const key = (type: string, repeat = false) => events.dispatchEvent(Object.assign(new Event(type), { code: 'Space', repeat }));

    key('keydown');
    expect(input.sample()).toMatchObject({ jump: true, handbrake: true });
    key('keydown', true);
    expect(input.sample()).toMatchObject({ jump: false, handbrake: true });
    key('keyup');
    expect(input.sample()).toMatchObject({ jump: false, handbrake: false });
    key('keydown');
    key('keyup');
    expect(input.sample()).toMatchObject({ jump: true, handbrake: false });
  });

  it('queues one jump per right bumper press and leaves A as sprint', () => {
    const pad = { mapping: 'standard', axes: [], buttons: Array.from({ length: 13 }, () => ({ value: 0 })) };
    vi.stubGlobal('navigator', { getGamepads: () => [pad] });
    const input = new Input(new EventTarget() as HTMLCanvasElement);

    pad.buttons[0].value = 1;
    expect(input.sample()).toMatchObject({ jump: false, handbrake: true, sprint: true });
    pad.buttons[0].value = 0;
    pad.buttons[5].value = 1;
    expect(input.sample()).toMatchObject({ jump: true, handbrake: true, sprint: false });
    expect(input.sample()).toMatchObject({ jump: false, handbrake: true });
    pad.buttons[5].value = 0;
    expect(input.sample()).toMatchObject({ jump: false, handbrake: false });
    pad.buttons[5].value = 1;
    expect(input.sample()).toMatchObject({ jump: true, handbrake: true });
  });
});
