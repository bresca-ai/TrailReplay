import { describe, expect, it } from 'vitest';
import { ExportWatchdog, formatExportEta } from './exportWatchdog';

describe('ExportWatchdog', () => {
  it('does not flag slow before minimum samples and elapsed time', () => {
    let clock = 0;
    const watchdog = new ExportWatchdog({
      totalFrames: 900,
      now: () => clock,
    });

    clock = 1000;
    const snap = watchdog.recordFrame(5);
    expect(snap.isSlow).toBe(false);
    expect(snap.estimatedRemainingMs).toBeNull();
  });

  it('flags slow exports when ETA exceeds threshold', () => {
    let clock = 0;
    const watchdog = new ExportWatchdog({
      totalFrames: 900,
      now: () => clock,
    });

    // 15 frames took 15s => 1000ms/frame => 885s (~14.75 min) remaining
    clock = 15_000;
    const snap = watchdog.recordFrame(15);
    expect(snap.isSlow).toBe(true);
    expect(snap.estimatedRemainingMs).toBe(885_000);
  });

  it('does not flag fast exports', () => {
    let clock = 0;
    const watchdog = new ExportWatchdog({
      totalFrames: 900,
      now: () => clock,
    });

    // 100 frames took 5s => 50ms/frame => 40s remaining
    clock = 5_000;
    const snap = watchdog.recordFrame(100);
    expect(snap.isSlow).toBe(false);
    expect(snap.estimatedRemainingMs).toBe(40_000);
  });

  it('formats ETA cleanly', () => {
    expect(formatExportEta(45_000)).toBe('45s');
    expect(formatExportEta(125_000)).toBe('2m 5s');
    expect(formatExportEta(3_600_000)).toBe('1h');
    expect(formatExportEta(5_400_000)).toBe('1h 30m');
  });
});
