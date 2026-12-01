export interface PicturePopupExportFrame {
  left: number;
  right: number;
  top: number;
  bottom: number;
  frameWidth: number;
  frameHeight: number;
}

export interface PicturePopupLayout {
  imageBoxWidth: number | string;
  imageBoxHeight: number | string;
  isExportSafe: boolean;
  popupStyle: {
    left: string | number;
    top: string | number;
    transform: string;
  };
}

export interface PicturePopupFit {
  /** Natural width / height of the photo, once it is known. */
  mediaAspect?: number | null;
  /** Live map container size in CSS px (used when no export frame is active). */
  containerSize?: { width: number; height: number } | null;
}

/**
 * Largest share of the frame a photo may cover. The rest stays map, so the
 * viewer keeps the context of where the photo was taken.
 */
export const PICTURE_POPUP_MAX_WIDTH = 0.94;
export const PICTURE_POPUP_MAX_HEIGHT = 0.9;

/**
 * The popup box takes the photo's own shape. A fixed near-fullscreen box
 * either crops the photo (object-fit: cover) or, as exports used to do,
 * letterboxes it inside a full-screen frame with empty bands around it.
 */
export function fitMediaBox(frameWidth: number, frameHeight: number, mediaAspect: number) {
  const maxWidth = frameWidth * PICTURE_POPUP_MAX_WIDTH;
  const maxHeight = frameHeight * PICTURE_POPUP_MAX_HEIGHT;
  const width = Math.min(maxWidth, maxHeight * mediaAspect);
  return { width, height: width / mediaAspect };
}

/**
 * Sizes and centers the picture popup. Once the photo's aspect ratio is known
 * (`fit.mediaAspect`) the box takes that shape, as large as fits inside
 * PICTURE_POPUP_MAX_WIDTH x PICTURE_POPUP_MAX_HEIGHT of the frame; before
 * that it falls back to a near-fullscreen box. When an `exportFrame` is known (export preview /
 * deterministic export), the box is measured against the visible crop area
 * in CSS px so it stays inside the export aspect ratio. Otherwise it's
 * centered in the map container using percentages, since the popup's parent
 * already fills that container.
 */
export function getPicturePopupLayout(
  exportFrame?: PicturePopupExportFrame | null,
  fit?: PicturePopupFit,
): PicturePopupLayout {
  const mediaAspect = fit?.mediaAspect;
  const hasAspect = typeof mediaAspect === 'number' && Number.isFinite(mediaAspect) && mediaAspect > 0;

  if (exportFrame) {
    const frameCenterX = exportFrame.left + exportFrame.frameWidth / 2;
    const frameCenterY = exportFrame.top + exportFrame.frameHeight / 2;

    if (hasAspect) {
      const box = fitMediaBox(exportFrame.frameWidth, exportFrame.frameHeight, mediaAspect);
      return {
        imageBoxWidth: box.width,
        imageBoxHeight: box.height,
        isExportSafe: true,
        popupStyle: { left: frameCenterX, top: frameCenterY, transform: 'translate(-50%, -50%)' },
      };
    }

    return {
      imageBoxWidth: exportFrame.frameWidth * 0.97,
      imageBoxHeight: exportFrame.frameHeight * 0.95,
      isExportSafe: true,
      popupStyle: {
        left: frameCenterX,
        top: frameCenterY,
        transform: 'translate(-50%, -50%)',
      },
    };
  }

  const container = fit?.containerSize;
  if (hasAspect && container && container.width > 0 && container.height > 0) {
    const box = fitMediaBox(container.width, container.height, mediaAspect);
    return {
      imageBoxWidth: box.width,
      imageBoxHeight: box.height,
      isExportSafe: false,
      popupStyle: { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' },
    };
  }

  return {
    imageBoxWidth: '97%',
    imageBoxHeight: '95%',
    isExportSafe: false,
    popupStyle: {
      left: '50%',
      top: '50%',
      transform: 'translate(-50%, -50%)',
    },
  };
}
