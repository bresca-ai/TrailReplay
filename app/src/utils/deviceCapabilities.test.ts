import { describe, expect, it } from 'vitest';
import {
  classifyDeviceTier,
  getRecommendedExportProfile,
  isSoftwareGpuRenderer,
} from './deviceCapabilities';

describe('deviceCapabilities', () => {
  it('detects software WebGL renderers', () => {
    expect(isSoftwareGpuRenderer('Google SwiftShader')).toBe(true);
    expect(isSoftwareGpuRenderer('llvmpipe (LLVM 15.0.7, 256 bits)')).toBe(true);
    expect(isSoftwareGpuRenderer('Apple M2')).toBe(false);
    expect(isSoftwareGpuRenderer(null)).toBe(false);
  });

  it('classifies low-end and old devices as low tier', () => {
    expect(classifyDeviceTier({ hardwareConcurrency: 2, deviceMemory: 8 })).toBe('low');
    expect(classifyDeviceTier({ hardwareConcurrency: 8, deviceMemory: 4 })).toBe('low');
    expect(classifyDeviceTier({ hardwareConcurrency: 4, deviceMemory: 4 })).toBe('low');
    expect(classifyDeviceTier({ hardwareConcurrency: 8, gpuRenderer: 'Google SwiftShader' })).toBe('low');
    expect(classifyDeviceTier({ hardwareConcurrency: 8, gpuRenderer: 'Intel(R) HD Graphics 4000' })).toBe('low');
  });

  it('classifies mid-range and high-end devices appropriately', () => {
    expect(classifyDeviceTier({ hardwareConcurrency: 4, deviceMemory: 8, gpuRenderer: 'Intel Iris Xe' })).toBe('medium');
    expect(classifyDeviceTier({ hardwareConcurrency: 6, deviceMemory: 8, gpuRenderer: 'Apple M1' })).toBe('medium');
    expect(classifyDeviceTier({ hardwareConcurrency: 8, deviceMemory: 8, gpuRenderer: 'Apple M2' })).toBe('high');
    expect(classifyDeviceTier({ hardwareConcurrency: 12, gpuRenderer: 'NVIDIA GeForce RTX 3070' })).toBe('high');
  });

  it('recommends 720p@24fps for low tier and 1080p@30fps otherwise', () => {
    expect(getRecommendedExportProfile('low')).toEqual({
      recommendedQuality: 'low',
      recommendedFps: 24,
    });
    expect(getRecommendedExportProfile('medium')).toEqual({
      recommendedQuality: 'medium',
      recommendedFps: 30,
    });
    expect(getRecommendedExportProfile('high')).toEqual({
      recommendedQuality: 'medium',
      recommendedFps: 30,
    });
  });
});
