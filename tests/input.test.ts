import { describe, expect, it } from 'vitest';
import { gesture } from '../src/core/input';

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
