import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Player } from '../src/actors/player';
import { Physics, RAPIER } from '../src/physics/physics';

let world: RAPIER.World;
let player: Player;

beforeAll(() => Physics.warmUp());
beforeEach(() => {
  world = new RAPIER.World({ x: 0, y: 0 });
  player = new Player(world, 0, 0);
});
afterEach(() => world.free());

describe('player jumping', () => {
  it.each([30, 60])('rises and lands at %i Hz, ignoring an extra press midair', (hz) => {
    const dt = 1 / hz;
    player.savePrev();
    player.step(0, 0, false, 0, dt, true);
    const takeoff = player.jumpHeight;
    expect(takeoff).toBeGreaterThan(0);
    expect(player.jumpHeightAt(0.5)).toBeCloseTo(takeoff / 2);

    for (let i = 1; i < hz / 2; i++) player.step(0, 0, false, 0, dt, i === 1);
    expect(player.jumpHeight).toBeGreaterThan(0);
    expect(player.jumpHeight).toBeLessThan(0.4);
    for (let i = 0; i < hz / 3; i++) player.step(0, 0, false, 0, dt);
    expect(player.jumpHeight).toBe(0);
    player.step(0, 0, false, 0, dt, true);
    expect(player.jumpHeight).toBeCloseTo(takeoff);
  });

  it('rejects jumps when swimming or down and clears height on placement', () => {
    const step = () => player.step(0, 0, false, 0, 1 / 60, true);
    player.swimming = true;
    step();
    expect(player.jumpHeight).toBe(0);
    player.swimming = false;
    player.down = 1;
    step();
    expect(player.jumpHeight).toBe(0);

    player.place(0, 0, 0);
    step();
    player.savePrev();
    player.place(3, 5, 0);
    expect(player.jumpHeightAt(0.5)).toBe(0);
    step();
    expect(player.jumpHeight).toBeGreaterThan(0);
  });
});
