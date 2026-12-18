import type { VideoQuality } from '@/types';

export type DeviceTier = 'low' | 'medium' | 'high';

export interface DeviceCapabilitySignals {
  hardwareConcurrency?: number;
  deviceMemory?: number;
  gpuRenderer?: string | null;
}

export interface DeviceCapabilities extends DeviceCapabilitySignals {
  tier: DeviceTier;
  isSoftwareRenderer: boolean;
  recommendedQuality: VideoQuality;
  recommendedFps: 24 | 30;
}

const SOFTWARE_RENDERER_PATTERN = /swiftshader|llvmpipe|softpipe|microsoft basic render|mesa offscreen/i;
const OLD_INTEGRATED_GPU_PATTERN = /intel.*(hd graphics [2345]\d{2,3}|gma|uhd graphics 60[05])|radeon hd [2-6]\d{3}|geforce [2-7]\d{2}\b/i;

export function isSoftwareGpuRenderer(renderer?: string | null): boolean {
  return Boolean(renderer && SOFTWARE_RENDERER_PATTERN.test(renderer));
}

export function classifyDeviceTier(signals: DeviceCapabilitySignals): DeviceTier {
  const { hardwareConcurrency, deviceMemory, gpuRenderer } = signals;

  if (isSoftwareGpuRenderer(gpuRenderer)) {
    return 'low';
  }

  if (typeof deviceMemory === 'number' && deviceMemory > 0 && deviceMemory <= 4) {
    return 'low';
  }

  if (typeof hardwareConcurrency === 'number' && hardwareConcurrency > 0 && hardwareConcurrency <= 2) {
    return 'low';
  }

  if (gpuRenderer && OLD_INTEGRATED_GPU_PATTERN.test(gpuRenderer)) {
    return 'low';
  }

  if (
    typeof hardwareConcurrency === 'number'
    && hardwareConcurrency <= 4
    && typeof deviceMemory === 'number'
    && deviceMemory <= 4
  ) {
    return 'low';
  }

  if (
    typeof hardwareConcurrency === 'number'
    && hardwareConcurrency >= 8
    && (deviceMemory === undefined || deviceMemory >= 8)
  ) {
    return 'high';
  }

  return 'medium';
}

export function getRecommendedExportProfile(tier: DeviceTier): {
  recommendedQuality: VideoQuality;
  recommendedFps: 24 | 30;
} {
  if (tier === 'low') {
    return { recommendedQuality: 'low', recommendedFps: 24 };
  }
  return { recommendedQuality: 'medium', recommendedFps: 30 };
}

function probeGpuRenderer(): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl || !('getExtension' in gl)) return null;
    const webgl = gl as WebGLRenderingContext;
    const debugInfo = webgl.getExtension('WEBGL_debug_renderer_info');
    const renderer = debugInfo
      ? webgl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)
      : webgl.getParameter(webgl.RENDERER);
    webgl.getExtension('WEBGL_lose_context')?.loseContext();
    return typeof renderer === 'string' && renderer.trim() ? renderer.trim() : null;
  } catch {
    return null;
  }
}

let cachedCapabilities: DeviceCapabilities | null = null;

export function resetDeviceCapabilitiesCache(): void {
  cachedCapabilities = null;
}

export function detectDeviceCapabilities(): DeviceCapabilities {
  if (cachedCapabilities) return cachedCapabilities;

  const nav = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { deviceMemory?: number })
    : undefined;
  const hardwareConcurrency = typeof nav?.hardwareConcurrency === 'number' && nav.hardwareConcurrency > 0
    ? nav.hardwareConcurrency
    : undefined;
  const deviceMemory = typeof nav?.deviceMemory === 'number' && nav.deviceMemory > 0
    ? nav.deviceMemory
    : undefined;
  const gpuRenderer = probeGpuRenderer();
  const tier = classifyDeviceTier({ hardwareConcurrency, deviceMemory, gpuRenderer });
  const { recommendedQuality, recommendedFps } = getRecommendedExportProfile(tier);

  cachedCapabilities = {
    tier,
    hardwareConcurrency,
    deviceMemory,
    gpuRenderer,
    isSoftwareRenderer: isSoftwareGpuRenderer(gpuRenderer),
    recommendedQuality,
    recommendedFps,
  };

  return cachedCapabilities;
}
