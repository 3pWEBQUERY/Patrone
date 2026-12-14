import { describe, expect, it } from 'vitest';
import { between, clamp01, crossProgress, easeInOut, pinProgress } from './scroll';

describe('clamp01', () => {
  it('keeps a number between 0 and 1', () => {
    expect(clamp01(-0.2)).toBe(0);
    expect(clamp01(0.4)).toBe(0.4);
    expect(clamp01(3)).toBe(1);
    expect(clamp01(Number.NaN)).toBe(0);
  });
});

describe('pinProgress', () => {
  const viewport = 800;

  it('is 0 until the scene reaches the top of the window', () => {
    expect(pinProgress({ top: 300, height: 2000 }, viewport)).toBe(0);
    expect(pinProgress({ top: 0, height: 2000 }, viewport)).toBe(0);
  });

  it('grows with the distance scrolled inside the scene', () => {
    expect(pinProgress({ top: -300, height: 2000 }, viewport)).toBe(0.25);
    expect(pinProgress({ top: -600, height: 2000 }, viewport)).toBe(0.5);
  });

  it('is 1 once the scene ends at the bottom of the window, and stays there', () => {
    expect(pinProgress({ top: -1200, height: 2000 }, viewport)).toBe(1);
    expect(pinProgress({ top: -1900, height: 2000 }, viewport)).toBe(1);
  });

  it('stays at 0 for a scene that is not taller than the window', () => {
    expect(pinProgress({ top: -100, height: 800 }, viewport)).toBe(0);
    expect(pinProgress({ top: -100, height: 500 }, viewport)).toBe(0);
  });
});

describe('crossProgress', () => {
  const viewport = 1000;

  // Lines at three quarters and one quarter of the window: shares a float holds exactly.
  it('starts when the top passes the first line and ends at the second', () => {
    expect(crossProgress({ top: 900, height: 300 }, viewport, 0.75, 0.25)).toBe(0);
    expect(crossProgress({ top: 750, height: 300 }, viewport, 0.75, 0.25)).toBe(0);
    expect(crossProgress({ top: 500, height: 300 }, viewport, 0.75, 0.25)).toBe(0.5);
    expect(crossProgress({ top: 250, height: 300 }, viewport, 0.75, 0.25)).toBe(1);
    expect(crossProgress({ top: -50, height: 300 }, viewport, 0.75, 0.25)).toBe(1);
  });

  it('is 0 when the two lines are the same or swapped', () => {
    expect(crossProgress({ top: 100, height: 300 }, viewport, 0.5, 0.5)).toBe(0);
    expect(crossProgress({ top: 100, height: 300 }, viewport, 0.2, 0.8)).toBe(0);
  });
});

describe('easeInOut', () => {
  it('keeps both ends and the middle', () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(0.5)).toBe(0.5);
    expect(easeInOut(1)).toBe(1);
  });

  it('is slow at the ends and never runs backwards', () => {
    expect(easeInOut(0.1)).toBeLessThan(0.1);
    expect(easeInOut(0.9)).toBeGreaterThan(0.9);
    let last = 0;
    for (let i = 1; i <= 20; i += 1) {
      const now = easeInOut(i / 20);
      expect(now).toBeGreaterThanOrEqual(last);
      last = now;
    }
  });

  it('does not leave 0 to 1 for values outside', () => {
    expect(easeInOut(-1)).toBe(0);
    expect(easeInOut(2)).toBe(1);
  });
});

describe('between', () => {
  it('maps a stretch of the way onto 0 to 1', () => {
    expect(between(0.1, 0.2, 0.7)).toBe(0);
    expect(between(0.45, 0.2, 0.7)).toBeCloseTo(0.5);
    expect(between(0.9, 0.2, 0.7)).toBe(1);
  });

  it('jumps when the stretch has no length', () => {
    expect(between(0.4, 0.5, 0.5)).toBe(0);
    expect(between(0.5, 0.5, 0.5)).toBe(1);
  });
});
