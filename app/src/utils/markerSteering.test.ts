import { describe, expect, it } from 'vitest';
import { MARKER_TURN_TIME_CONSTANT_MS, steerMarker } from './markerSteering';

describe('3D marker steering', () => {
  it('eases toward the trail heading without overshooting', () => {
    let state = steerMarker(null, 0, 0);
    state = steerMarker(state, 90, MARKER_TURN_TIME_CONSTANT_MS);
    expect(state.heading).toBeGreaterThan(50);
    expect(state.heading).toBeLessThan(65);
    let time = MARKER_TURN_TIME_CONSTANT_MS;
    let previous = state.heading;
    for (let i = 0; i < 40; i += 1) {
      time += 33;
      state = steerMarker(state, 90, time);
      expect(state.heading).toBeGreaterThanOrEqual(previous);
      expect(state.heading).toBeLessThanOrEqual(90);
      previous = state.heading;
    }
    expect(state.heading).toBeGreaterThan(85);
  });
  it('damps small fast wiggles strongly while still turning fast into real corners', () => {
    // Alternating +-15° wiggle every 33ms frame should barely move the marker.
    let wiggle = steerMarker(null, 0, 0);
    let maxWiggle = 0;
    for (let i = 1; i <= 12; i += 1) {
      wiggle = steerMarker(wiggle, i % 2 === 1 ? 15 : 345, i * 33);
      const offset = Math.abs(((wiggle.heading + 180) % 360) - 180);
      maxWiggle = Math.max(maxWiggle, offset);
    }
    expect(maxWiggle).toBeLessThan(2.5);

    // A real 90° turn should cover >75% of the turn within 200ms.
    let corner = steerMarker(null, 0, 0);
    for (let time = 33; time <= 200; time += 33) corner = steerMarker(corner, 90, time);
    expect(corner.heading).toBeGreaterThan(68);
  });
  it('uses the short direction across north and ignores small jitter', () => {
    expect(steerMarker({ heading: 359, timeMs: 0 }, 1, 100).heading).toBe(359);
    const east = steerMarker({ heading: 350, timeMs: 0 }, 10, 100).heading;
    expect(east > 350 || east < 10).toBe(true);
    const west = steerMarker({ heading: 10, timeMs: 0 }, 350, 100).heading;
    expect(west < 10 || west > 350).toBe(true);
  });
  it('turns at the same speed at different frame rates', () => {
    let fastFrames = steerMarker(null, 0, 0);
    for (let time = 20; time <= 200; time += 20) fastFrames = steerMarker(fastFrames, 170, time);
    let slowFrames = steerMarker(null, 0, 0);
    for (let time = 50; time <= 200; time += 50) slowFrames = steerMarker(slowFrames, 170, time);
    expect(fastFrames.heading).toBeCloseTo(slowFrames.heading, 5);
  });
  it('a one-frame wobble in the trail barely moves the figure', () => {
    let state = steerMarker(null, 0, 0);
    state = steerMarker(state, 40, 33);
    expect(state.heading).toBeLessThan(15);
    state = steerMarker(state, 0, 66);
    expect(state.heading).toBeLessThan(10);
  });
  it('holds on repeated frames and resets after a seek or restart', () => {
    const initial = { heading: 0, timeMs: 1000 };
    expect(steerMarker(initial, 90, 1000).heading).toBe(0);
    expect(steerMarker(initial, 90, 100).heading).toBe(90);
    expect(steerMarker(initial, 90, 4000).heading).toBe(90);
  });
});
