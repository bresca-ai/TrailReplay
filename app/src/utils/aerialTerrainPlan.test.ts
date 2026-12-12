import { describe, expect, it } from 'vitest';
import { aerialBearingDifference, aerialCameraDimensions, aerialLookAheadPoint, aerialSightlineObstruction, buildTerrainCameraPlan, getReadyAerialTerrainPlan, limitGlideWeights, trailingFlightBearing, planAerialBearingIndices, registerAerialTerrainPlan, terrainPlanBearing, terrainPlanPitch, smoothTerrainPitchCaps, terrainTileCoverage, unregisterAerialTerrainPlan, waitForAerialTerrainPlan } from './aerialTerrainPlan';
import { getAerialFollowBearing } from './replayCameraPlan';
import { effectiveTerrainExaggeration } from './terrainExaggeration';

describe('route-wide aerial terrain plan', () => {
  it('anticipates a ridge and eases back without exceeding its safe pitch', () => {
    const caps = Array.from({ length: 101 }, (_, i) => i >= 48 && i <= 52 ? 52 : 85);
    const smooth = smoothTerrainPitchCaps(caps, 60);
    expect(smooth[46]).toBeLessThan(85);
    expect(smooth[48]).toBeLessThanOrEqual(52);
    expect(smooth[54]).toBeLessThan(85);
    for (let i = 1; i < smooth.length; i++) expect(Math.abs(smooth[i] - smooth[i - 1])).toBeLessThanOrEqual(7.21);
    const plan = [0, 0, 0] as number[] & { pitchCaps?: number[] };
    plan.pitchCaps = [70, 40, 70];
    expect(terrainPlanPitch(plan, 0.5, 75)).toBe(40);
    expect(terrainPlanPitch(plan, 0.5, 30)).toBe(30);
    expect(terrainPlanPitch([0, 0], 0.5, 75)).toBe(75);
  });
  it('plans a smooth lower pitch when every opening view crosses high terrain', () => {
    const path = Array.from({ length: 101 }, (_, i) => [0, i * 0.0001]);
    const geometry = { elevationData: path.map(() => ({ elevation: 0 })), viewportHeight: 720, durationSeconds: 60 };
    const elevation = ([lon, lat]: [number, number]) => Math.abs(lon) > 0.002 || lat < -0.002 || lat > 0.012 ? 1000 : 0;
    const plan = buildTerrainCameraPlan(path, elevation, 1, 0, geometry)!;
    const caps = (plan as number[] & { pitchCaps: number[] }).pitchCaps;
    expect(caps).toHaveLength(151);
    expect(Math.min(...caps)).toBeLessThan(60);
    expect(Math.min(...caps)).toBeGreaterThanOrEqual(48);
    for (let i = 1; i < caps.length; i++) expect(Math.abs(caps[i] - caps[i - 1])).toBeLessThanOrEqual(4.81);
  });
  it('uses the same terrain scale as the renderer for recorded elevation and unusual settings', () => {
    expect(effectiveTerrainExaggeration({ show3DTerrain: true })).toBe(1);
    expect(effectiveTerrainExaggeration({ show3DTerrain: true, recordedElevationPrototype: true, terrainExaggeration: 2 })).toBe(1);
    expect(effectiveTerrainExaggeration({ show3DTerrain: true, terrainExaggeration: 8 })).toBe(3);
    expect(effectiveTerrainExaggeration({ show3DTerrain: false, terrainExaggeration: 2 })).toBe(0);
  });
  const route = Array.from({ length: 101 }, (_, i) => [0, i * 0.0001]);
  it('matches the measured MapLibre camera distance at the Montroig descent', () => {
    const camera = aerialCameraDimensions(41.884803, 14.71656, 74.5568, 675);
    expect(camera.radius).toBeCloseTo(2112, -1);
    expect(camera.height).toBeCloseTo(584, -1);
  });
  it('looks ahead by route distance through a bend and stops at the end', () => {
    const bend = [[0, 0], [0.001, 0], [0.001, 0.01]];
    const ahead = aerialLookAheadPoint(bend, 0, 500)!;
    expect(ahead[0]).toBeCloseTo(0.001, 6);
    expect(ahead[1]).toBeCloseTo((500 - 111.32) / 111320, 5);
    expect(aerialLookAheadPoint(bend, 1, 500)).toEqual(bend[2]);
  });
  it('chooses a continuous alternative when a ridge blocks the planned view', () => {
    const flat = buildTerrainCameraPlan(route, () => 0, 1);
    const ridge = buildTerrainCameraPlan(route, ([, lat]) => lat < -0.001 ? 1100 : 0, 1);
    expect(flat).not.toBeNull();
    expect(ridge).not.toBeNull();
    expect(ridge!.every(Number.isFinite)).toBe(true);
    expect(Math.abs(((ridge![0] - flat![0] + 540) % 360) - 180)).toBeGreaterThanOrEqual(30);
    for (let i = 1; i < ridge!.length; i++) expect(Math.abs(ridge![i] - ridge![i - 1])).toBeLessThan(20);
    expect(Number.isFinite(terrainPlanBearing(ridge!, 0.505))).toBe(true);
  });
  it('refuses a partial terrain plan when elevation is missing', () => {
    expect(buildTerrainCameraPlan(route, () => null, 1)).toBeNull();
  });
  it('starts looking along the first leg when terrain permits', () => {
    const modestRidge = buildTerrainCameraPlan(route, ([, lat]) => lat < -0.001 ? 30 : 0, 1);
    expect(modestRidge).not.toBeNull();
    expect(Math.abs(aerialBearingDifference(modestRidge![0], 0))).toBeLessThan(30);
  });
  it('uses the direction of a short route for its opening', () => {
    const shortRoute = [[0, 0], [0.001, 0]];
    const plan = buildTerrainCameraPlan(shortRoute, () => 0, 1);
    expect(plan).not.toBeNull();
    expect(Math.abs(aerialBearingDifference(plan![0], 90))).toBeLessThan(30);
  });
  it('flies behind the route through a bend rather than turning at its corner', () => {
    const bend = [[0, 0], [0.009, 0], [0.009, 0.009]];
    expect(trailingFlightBearing(bend, 0)).toBeCloseTo(90, 0);
    expect(trailingFlightBearing(bend, 0.5)).toBeCloseTo(90, 0);
    const afterCorner = trailingFlightBearing(bend, 0.75);
    expect(afterCorner).toBeGreaterThan(30);
    expect(afterCorner).toBeLessThan(75);
    expect(trailingFlightBearing(bend, 1)).toBeLessThan(afterCorner);
  });
  it('stays behind an unobstructed route as it curves around', () => {
    const curve = Array.from({ length: 101 }, (_, i) => {
      const angle = Math.PI * i / 100;
      return [0.01 * (1 - Math.cos(angle)), 0.01 * Math.sin(angle)];
    });
    const plan = buildTerrainCameraPlan(curve, () => 0, 1);
    expect(plan).not.toBeNull();
    const frontViews = plan!.filter((bearing, i) =>
      Math.abs(aerialBearingDifference(bearing, getAerialFollowBearing(curve, i / (plan!.length - 1)))) > 90);
    expect(frontViews.length).toBeLessThan(10);
  });
  it('detects a narrow ridge between the old sparse sight-line samples', () => {
    const target: [number, number] = [0, 0];
    const camera: [number, number] = [0, 0.0145];
    const ridge = ([, lat]: [number, number]) => lat > 0.003 && lat < 0.0035 ? 200 : 0;
    expect(aerialSightlineObstruction(target, 0, camera, 380, ridge, 1)).toBeGreaterThan(100);
    expect(aerialSightlineObstruction(target, 0, camera, 380, () => 0, 1)).toBe(0);
    expect(aerialSightlineObstruction(target, 0, camera, 380, () => null, 1)).toBeNull();
  });
  it('starts a necessary turn early and spreads it across the route', () => {
    const viewCosts = Array.from({ length: 8 }, (_, frame) =>
      Array.from({ length: 24 }, (_, direction) => {
        if (frame === 0) return direction === 0 ? 0 : 5000;
        if (frame === 7) return direction === 3 ? 0 : 5000;
        return 0;
      }));
    const planned = planAerialBearingIndices(viewCosts);
    expect(planned[0]).toBe(0);
    expect(planned[7]).toBe(3);
    const turns = planned.slice(1).map((direction, index) => Math.abs(aerialBearingDifference(direction * 15, planned[index] * 15)));
    expect(Math.max(...turns)).toBeLessThanOrEqual(15);
    expect(turns.filter(turn => turn > 0).length).toBeGreaterThanOrEqual(3);
  });
  it('limits a terrain-driven turn even when a sudden change looks cheaper', () => {
    const viewCosts = Array.from({ length: 8 }, (_, frame) =>
      Array.from({ length: 24 }, (_, direction) =>
        direction === (frame < 4 ? 0 : 4) ? 0 : 100000));
    const planned = planAerialBearingIndices(viewCosts);
    for (let i = 1; i < planned.length; i++) {
      expect(Math.abs(aerialBearingDifference(planned[i] * 15, planned[i - 1] * 15))).toBeLessThanOrEqual(15);
    }
  });
  it('accounts for camera travel when choosing between equally clear views', () => {
    const viewCosts = [[0, 10000, 10000, 10000], [20, 0, 10000, 10000]];
    const motionCosts = [[], Array.from({ length: 4 }, () => [0, 1000, 0, 0])];
    expect(planAerialBearingIndices(viewCosts, motionCosts)).toEqual([0, 0]);
  });
  it('keeps moving along a clear curved route instead of pivoting in place', () => {
    const curve = Array.from({ length: 101 }, (_, i) => {
      const angle = Math.PI * i / 200;
      return [0.08 * (1 - Math.cos(angle)), 0.08 * Math.sin(angle)];
    });
    const plan = buildTerrainCameraPlan(curve, () => 0, 1)!;
    const camera = (i: number) => {
      const radians = terrainPlanBearing(plan, i / (curve.length - 1)) * Math.PI / 180;
      return [curve[i][0] * 111320 - Math.sin(radians) * 1450, curve[i][1] * 111320 - Math.cos(radians) * 1450];
    };
    let stalled = 0;
    for (let i = 1; i < curve.length; i++) {
      const [x0, y0] = camera(i - 1), [x1, y1] = camera(i);
      const dx = (curve[i][0] - curve[i - 1][0]) * 111320;
      const dy = (curve[i][1] - curve[i - 1][1]) * 111320;
      const routeDistance = Math.hypot(dx, dy);
      const forward = ((x1 - x0) * dx + (y1 - y0) * dy) / routeDistance;
      if (forward < routeDistance * 0.25) stalled++;
    }
    expect(stalled).toBeLessThan(10);
  });
  it('plans smooth, finite camera bearings on a clear bend', () => {
    const curve = Array.from({ length: 101 }, (_, i) => {
      const angle = Math.PI * i / 200;
      return [0.04 * (1 - Math.cos(angle)), 0.04 * Math.sin(angle)];
    });
    const geometry = { elevationData: curve.map(() => ({ elevation: 0 })), viewportHeight: 720 };
    const plan = buildTerrainCameraPlan(curve, () => 0, 1, 0.01, geometry)!;
    expect(plan.every(Number.isFinite)).toBe(true);
    expect(plan.slice(1).every((bearing, i) => Math.abs(bearing - plan[i]) < 20)).toBe(true);
  });
  it('eases the camera adjustment down before a restricted view and back up afterwards', () => {
    const limits = [1, 1, 1, 0, 1, 1, 1];
    const weights = limitGlideWeights(limits);
    expect(weights).toEqual([0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75]);
    expect(weights.every((value, i) => value <= limits[i])).toBe(true);
    const shorterReplay = limitGlideWeights(limits, 0.125);
    expect(shorterReplay[2]).toBe(0.125);
    expect(shorterReplay[4]).toBe(0.125);
  });
  it('keeps terrain coverage bounded by lowering resolution for a long route', () => {
    const longRoute = Array.from({ length: 101 }, (_, i) => [i * 0.1, 40]);
    const coverage = terrainTileCoverage(longRoute);
    expect(coverage).not.toBeNull();
    expect(coverage!.zoom).toBeLessThan(12);
    expect(coverage!.keys.size).toBeLessThanOrEqual(128);
  });
  it('covers intermediate route samples even when the planned poses are far apart', () => {
    const longRoute = Array.from({ length: 101 }, (_, i) => [i * 0.5, 40]);
    const coverage = terrainTileCoverage(longRoute)!;
    const world = 2 ** coverage.zoom;
    // Each planned sightline also reads the route 0.4% before and after its
    // marker; those readings can lie well outside the camera-radius disk.
    for (let i = 0; i < 100; i++) for (const delta of [0.004, 0.006]) {
      const longitude = (i / 100 + delta) * 50;
      const x = Math.floor((longitude + 180) / 360 * world);
      const y = Math.floor((1 - Math.asinh(Math.tan(40 * Math.PI / 180)) / Math.PI) / 2 * world);
      expect(coverage.keys.has(`${x}/${y}`)).toBe(true);
    }
  });
  it('handles multiple turns and joins planned bearings without a velocity jump', () => {
    expect(aerialBearingDifference(10, 1090)).toBe(0);
    expect(aerialBearingDifference(350, 730)).toBe(-20);
    const plan = [0, 10, 40, 55];
    const epsilon = 0.00001, pivot = 1 / 3;
    const left = (terrainPlanBearing(plan, pivot) - terrainPlanBearing(plan, pivot - epsilon)) / epsilon;
    const right = (terrainPlanBearing(plan, pivot + epsilon) - terrainPlanBearing(plan, pivot)) / epsilon;
    expect(left).toBeCloseTo(right, 1);
  });
  it('waits for a replacement plan if preparation changes during export', async () => {
    let finish!: (value: number[] | null) => void;
    const first = new Promise<number[] | null>(resolve => { finish = resolve; });
    registerAerialTerrainPlan(route, first);
    const waiting = waitForAerialTerrainPlan(route);
    registerAerialTerrainPlan(route, Promise.resolve([20, 30]));
    finish(null);
    await expect(waiting).resolves.toEqual([20, 30]);
  });
  it('exposes only the current completed plan to the shot editor', async () => {
    let finish!: (value: number[] | null) => void;
    const oldPlan = new Promise<number[] | null>(resolve => { finish = resolve; });
    const replacement = Promise.resolve([20, 30]);
    registerAerialTerrainPlan(route, oldPlan);
    registerAerialTerrainPlan(route, replacement);
    await replacement;
    finish([1, 2]);
    await oldPlan;
    expect(getReadyAerialTerrainPlan(route)).toEqual([20, 30]);
    unregisterAerialTerrainPlan(route, oldPlan);
    expect(getReadyAerialTerrainPlan(route)).toEqual([20, 30]);
    unregisterAerialTerrainPlan(route, replacement);
    expect(getReadyAerialTerrainPlan(route)).toBeNull();
  });

  it('does not globally lower flat-section pitch caps when a single ridge requires a local dip', () => {
    const raw = Array.from({ length: 101 }, (_, i) => (i >= 46 && i <= 52 ? 52 : 85));
    const smooth = smoothTerrainPitchCaps(raw, 42);
    expect(smooth[48]).toBeLessThanOrEqual(52);
    // Recovers back to full cinematic pitch within ~3.5 s after the summit
    // instead of lingering top-down for 10+ seconds.
    expect(smooth[62]).toBeGreaterThan(80);
    // Distant flat sections stay at 85 rather than being dragged down globally.
    expect(smooth[10]).toBeGreaterThan(84);
    expect(smooth[90]).toBeGreaterThan(84);
  });

  it('glides toward the open side of a mountain valley on steep climbs', () => {
    // Route heading due north (bearing 0) climbing 300 m along a mountainside:
    // West (left, lon < 0) drops 180 m into a valley; East (right, lon > 0) rises 120 m into a wall.
    const climbRoute = Array.from({ length: 101 }, (_, i) => [0, i * 0.0005]);
    const elevationData = climbRoute.map((_, i) => ({ progress: i / 100, elevation: 200 + i * 3 }));
    const valleyDem = ([lon, lat]: [number, number]) => {
      const routeH = 200 + Math.max(0, Math.min(1, lat / 0.05)) * 300;
      if (lon < -0.001) return routeH - 180;
      if (lon > 0.001) return routeH + 120;
      return routeH;
    };
    const plan = buildTerrainCameraPlan(climbRoute, valleyDem, 1, 0, {
      elevationData,
      viewportHeight: 720,
      durationSeconds: 60,
    })!;
    expect(plan).not.toBeNull();
    // Looking from the west valley toward the east slope means positive bearing (> 15° east of north).
    const midBearing = terrainPlanBearing(plan, 0.5);
    expect(midBearing).toBeGreaterThan(15);
  });

  it('rotates around an occluded uphill ridge instead of losing sight behind it', () => {
    // Route heading due north climbing steadily; a tall ridge sits directly behind (south of) the midpoint.
    const climbRoute = Array.from({ length: 101 }, (_, i) => [0, i * 0.0005]);
    const elevationData = climbRoute.map((_, i) => ({ progress: i / 100, elevation: 200 + i * 3 }));
    const ridgeBehindDem = ([lon, lat]: [number, number]) => {
      const routeH = 200 + Math.max(0, Math.min(1, lat / 0.05)) * 300;
      // High ridge directly behind the middle stretch (narrow corridor around lon=0, south of mid).
      if (Math.abs(lon) < 0.004 && lat >= 0.015 && lat <= 0.024) return routeH + 260;
      return routeH;
    };
    const plan = buildTerrainCameraPlan(climbRoute, ridgeBehindDem, 1, 0, {
      elevationData,
      viewportHeight: 720,
      durationSeconds: 60,
    })!;
    expect(plan).not.toBeNull();
    const midBearing = terrainPlanBearing(plan, 0.55);
    expect(Math.abs(aerialBearingDifference(midBearing, 0))).toBeGreaterThan(20);
  });

  it('always starts looking forward down the route even with a mountain wall behind the start', () => {
    const startRoute = Array.from({ length: 101 }, (_, i) => [0, i * 0.0005]);
    const elevationData = startRoute.map((_, i) => ({ progress: i / 100, elevation: 1000 + i * 2 }));
    // Steep mountain wall directly behind the start (lat < 0).
    const wallBehindStart = ([, lat]: [number, number]) => (lat < -0.001 ? 1600 : 1000);
    const plan = buildTerrainCameraPlan(startRoute, wallBehindStart, 1, 0, {
      elevationData,
      viewportHeight: 720,
      durationSeconds: 60,
    })!;
    expect(plan).not.toBeNull();
    // Must look forward (within 75° of route heading 0°), never from the front (> 90°).
    expect(Math.abs(aerialBearingDifference(plan[0], 0))).toBeLessThan(75);
  });

  it('produces lower total bearing turn when cameraStability is 0 vs 1', () => {
    const windingRoute = Array.from({ length: 101 }, (_, i) => {
      const t = i / 100;
      return [Math.sin(t * Math.PI * 3) * 0.008, t * 0.04];
    });
    const elevationData = windingRoute.map((_, i) => ({ progress: i / 100, elevation: 600 + Math.sin(i / 8) * 120 }));
    const ridgeDem = ([lon, lat]: [number, number]) => 600 + Math.sin(lon * 250) * 180 + Math.cos(lat * 200) * 120;
    const totalTurn = (stability: number) => {
      const plan = buildTerrainCameraPlan(windingRoute, ridgeDem, 1, 0, {
        elevationData,
        viewportHeight: 720,
        durationSeconds: 45,
        cameraStability: stability,
      })!;
      expect(plan).not.toBeNull();
      return plan.slice(1).reduce((sum, b, idx) => sum + Math.abs(aerialBearingDifference(b, plan[idx])), 0);
    };
    expect(totalTurn(0)).toBeLessThan(totalTurn(1));
  });

  it('does not fly backwards for sustained frames after an out-and-back 180° hairpin', () => {
    // Head north 2.5 km, make a sharp 180° turnaround, then return south offset slightly east.
    const out = Array.from({ length: 50 }, (_, i) => [0, i * 0.00045]);
    const back = Array.from({ length: 51 }, (_, i) => [0.0008, (49 - i) * 0.00045]);
    const hairpin = [...out, ...back];
    const elevationData = hairpin.map((_, i) => ({ progress: i / 100, elevation: 500 }));
    const plan = buildTerrainCameraPlan(hairpin, () => 500, 1, 0, {
      elevationData,
      viewportHeight: 720,
      durationSeconds: 45,
    })!;
    expect(plan).not.toBeNull();
    let maxConsecutiveBack = 0;
    let consecutiveBack = 0;
    for (let i = 0; i < plan.length; i++) {
      const p = i / (plan.length - 1);
      if (Math.abs(aerialBearingDifference(plan[i], getAerialFollowBearing(hairpin, p))) > 105) {
        consecutiveBack++;
        maxConsecutiveBack = Math.max(maxConsecutiveBack, consecutiveBack);
      } else {
        consecutiveBack = 0;
      }
    }
    // At 151 samples over 45s (~0.3s/sample), <= 2.5s means <= 8 consecutive samples.
    expect(maxConsecutiveBack).toBeLessThanOrEqual(8);
  });
});
