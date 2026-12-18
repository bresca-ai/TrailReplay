import { isHeicFile } from '@/utils/files';
import { detectDeviceCapabilities } from '@/utils/deviceCapabilities';

export interface RenderableImageAsset {
  displayFile?: File;
  url: string;
}

function getJpegFileName(name: string): string {
  return name.replace(/\.(heic|heif|png|webp|jpeg|jpg)$/i, '.jpg');
}

export function getMaxImageLongEdge(): number {
  const { tier } = detectDeviceCapabilities();
  return tier === 'low' ? 1280 : 1920;
}

export async function downscaleImageFileIfNeeded(
  file: File,
  maxLongEdge = getMaxImageLongEdge(),
): Promise<File | null> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    return null;
  }
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    const longEdge = Math.max(width, height);
    if (longEdge <= maxLongEdge || longEdge <= 0) {
      return null;
    }

    const scale = maxLongEdge / longEdge;
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.88),
    );
    if (!blob || blob.size >= file.size) {
      return null;
    }

    return new File([blob], getJpegFileName(file.name), {
      type: 'image/jpeg',
      lastModified: file.lastModified,
    });
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}

export async function createRenderableImageAsset(file: File): Promise<RenderableImageAsset> {
  if (!isHeicFile(file)) {
    const downscaled = await downscaleImageFileIfNeeded(file);
    const effective = downscaled ?? file;
    return {
      ...(downscaled ? { displayFile: downscaled } : {}),
      url: URL.createObjectURL(effective),
    };
  }

  try {
    const { heicTo } = await import('heic-to');
    const convertedBlob = await heicTo({
      blob: file,
      type: 'image/jpeg',
      quality: 0.92,
    });
    const convertedFile = new File([convertedBlob], getJpegFileName(file.name), {
      type: 'image/jpeg',
      lastModified: file.lastModified,
    });
    const downscaled = await downscaleImageFileIfNeeded(convertedFile);
    const displayFile = downscaled ?? convertedFile;

    return {
      displayFile,
      url: URL.createObjectURL(displayFile),
    };
  } catch (error) {
    console.warn('Failed to convert HEIC/HEIF image for preview:', error);
    return {
      url: URL.createObjectURL(file),
    };
  }
}
