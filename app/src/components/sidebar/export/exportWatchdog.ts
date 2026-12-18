export interface ExportWatchdogSnapshot {
  completedFrames: number;
  totalFrames: number;
  msPerFrame: number;
  estimatedRemainingMs: number | null;
  isSlow: boolean;
}

export interface ExportWatchdogOptions {
  totalFrames: number;
  minSampleFrames?: number;
  minElapsedMs?: number;
  slowEtaThresholdMs?: number;
  slowFrameThresholdMs?: number;
  now?: () => number;
}

export class ExportWatchdog {
  private readonly totalFrames: number;
  private readonly minSampleFrames: number;
  private readonly minElapsedMs: number;
  private readonly slowEtaThresholdMs: number;
  private readonly slowFrameThresholdMs: number;
  private readonly now: () => number;
  private readonly startedAt: number;
  private completedFrames = 0;

  constructor(options: ExportWatchdogOptions) {
    this.totalFrames = Math.max(1, Math.round(options.totalFrames));
    this.minSampleFrames = options.minSampleFrames ?? 15;
    this.minElapsedMs = options.minElapsedMs ?? 5_000;
    this.slowEtaThresholdMs = options.slowEtaThresholdMs ?? 10 * 60 * 1000; // 10 min
    this.slowFrameThresholdMs = options.slowFrameThresholdMs ?? 1_500; // 1.5s/frame
    this.now = options.now ?? (() => performance.now());
    this.startedAt = this.now();
  }

  recordFrame(count = 1): ExportWatchdogSnapshot {
    this.completedFrames += count;
    const elapsedMs = Math.max(0, this.now() - this.startedAt);
    const msPerFrame = this.completedFrames > 0 ? elapsedMs / this.completedFrames : 0;
    const hasEnoughSamples =
      this.completedFrames >= this.minSampleFrames && elapsedMs >= this.minElapsedMs;
    const remainingFrames = Math.max(0, this.totalFrames - this.completedFrames);
    const estimatedRemainingMs = hasEnoughSamples ? Math.round(remainingFrames * msPerFrame) : null;
    const isSlow = hasEnoughSamples && (
      (estimatedRemainingMs !== null && estimatedRemainingMs >= this.slowEtaThresholdMs)
      || msPerFrame >= this.slowFrameThresholdMs
    );

    return {
      completedFrames: this.completedFrames,
      totalFrames: this.totalFrames,
      msPerFrame,
      estimatedRemainingMs,
      isSlow,
    };
  }
}

export function formatExportEta(ms: number): string {
  const totalSeconds = Math.max(1, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) {
    return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`;
}
