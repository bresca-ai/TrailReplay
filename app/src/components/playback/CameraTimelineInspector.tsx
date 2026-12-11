import { Camera, Crosshair, Sparkles, Trash2, X } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
import { formatDuration } from '@/utils/units';
import type { AutoCameraPlane } from '@/utils/autoCameraPlanes';
import {
  LOCAL_SHOT_MAX_HOLD_MS,
  type CinematicCameraKeyframe,
  type CinematicKeyframeEasing,
  type CinematicKeyframeFrame,
} from '@/utils/cinematicCameraPlan';
import { PLANE_KIND_KEYS } from './cameraTimelineUtils';

interface AutoPlaneInspectorProps {
  plane: AutoCameraPlane;
  totalSeconds: number;
  canCustomize: boolean;
  onCustomize: (plane: AutoCameraPlane) => void;
  onClose: () => void;
}

export function AutoPlaneInspector({
  plane,
  totalSeconds,
  canCustomize,
  onCustomize,
  onClose,
}: AutoPlaneInspectorProps) {
  const { t } = useI18n();
  return (
    <div
      role="region"
      aria-label={t('settings.cinematicCamera.timeline.autoInspectorAria')}
      className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-[var(--evergreen)]/45 bg-[var(--evergreen)]/5 px-3 py-2 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 rounded-full border border-dashed border-[var(--evergreen)]/50 bg-[var(--canvas)] px-2 py-0.5 text-[10px] font-semibold text-[var(--evergreen)]">
          <Sparkles className="h-2.5 w-2.5" />
          {t('settings.cinematicCamera.timeline.autoPlaneTag', { kind: t(PLANE_KIND_KEYS[plane.kind]) })}
        </span>
        <span className="tabular-nums text-[var(--evergreen)] font-medium">
          {formatDuration(plane.progress * totalSeconds)} · {Math.round(plane.pitch)}° · z{plane.zoom.toFixed(1)}
        </span>
        <span className="hidden text-[11px] text-[var(--evergreen-60)] md:inline">
          {t('settings.cinematicCamera.timeline.autoPlaneHint')}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onCustomize(plane)}
          disabled={!canCustomize}
          className="rounded-md border border-[var(--trail-orange)] bg-[var(--trail-orange)] px-2.5 py-1 text-[11px] font-semibold text-[var(--canvas)] hover:brightness-105 disabled:opacity-40"
        >
          {t('settings.cinematicCamera.timeline.customizeShot')}
        </button>
        <button
          type="button"
          aria-label={t('settings.cinematicCamera.timeline.closeInspector')}
          onClick={onClose}
          className="rounded p-1 text-[var(--evergreen-60)] hover:bg-[var(--evergreen)]/10 hover:text-[var(--evergreen)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

interface CustomShotInspectorProps {
  keyframe: CinematicCameraKeyframe;
  progress: number;
  shotIndex: number;
  totalSeconds: number;
  onUpdateHoldMs: (holdDurationMs: number) => void;
  onChangeFrame: (frame: CinematicKeyframeFrame) => void;
  onChangeEasing: (easing: CinematicKeyframeEasing) => void;
  onUseCurrentMapView: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export function CustomShotInspector({
  keyframe,
  progress,
  shotIndex,
  totalSeconds,
  onUpdateHoldMs,
  onChangeFrame,
  onChangeEasing,
  onUseCurrentMapView,
  onDelete,
  onClose,
}: CustomShotInspectorProps) {
  const { t } = useI18n();
  return (
    <div
      role="region"
      aria-label={t('settings.cinematicCamera.timeline.customInspectorAria')}
      className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-[var(--trail-orange)]/45 bg-[var(--trail-orange-15)]/40 px-3 py-2 text-xs"
    >
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--trail-orange)] px-2 py-0.5 text-[10px] font-semibold text-[var(--canvas)]">
          <Camera className="h-2.5 w-2.5" />
          {t('settings.cinematicCamera.timeline.shotLabel', { index: shotIndex + 1 })}
        </span>
        <span className="tabular-nums font-medium text-[var(--evergreen)]">
          {formatDuration(progress * totalSeconds)} · {Math.round(keyframe.pitchDeg)}° · z{keyframe.zoom.toFixed(1)}
        </span>
      </div>

      <label className="flex items-center gap-1.5 text-[11px] text-[var(--evergreen)]">
        <span className="text-[var(--evergreen-60)]">{t('settings.cinematicCamera.timeline.holdShort')}</span>
        <input
          type="range"
          aria-label={t('settings.cinematicCamera.timeline.holdAria')}
          min={0}
          max={Math.min(20, LOCAL_SHOT_MAX_HOLD_MS / 1000)}
          step={0.5}
          value={(keyframe.holdDurationMs ?? 0) / 1000}
          onChange={(e) => onUpdateHoldMs(Math.round(Number(e.target.value) * 1000))}
          className="w-20 accent-[var(--trail-orange)]"
        />
        <span className="w-8 tabular-nums font-semibold">
          {((keyframe.holdDurationMs ?? 0) / 1000).toFixed(1)}{t('settings.cinematicCamera.secondsShort')}
        </span>
      </label>

      <label className="flex items-center gap-1.5 text-[11px] text-[var(--evergreen)]">
        <span className="text-[var(--evergreen-60)]">{t('settings.cinematicCamera.timeline.referenceShort')}</span>
        <select
          aria-label={t('settings.cinematicCamera.timeline.referenceAria')}
          value={keyframe.frame}
          onChange={(e) => onChangeFrame(e.target.value as CinematicKeyframeFrame)}
          className="rounded border border-[var(--evergreen)]/25 bg-[var(--canvas)] px-1.5 py-0.5 text-[11px] text-[var(--evergreen)]"
        >
          <option value="route">{t('settings.cinematicCamera.frameRoute')}</option>
          <option value="world">{t('settings.cinematicCamera.frameWorld')}</option>
        </select>
      </label>

      <label className="flex items-center gap-1.5 text-[11px] text-[var(--evergreen)]">
        <span className="text-[var(--evergreen-60)]">{t('settings.cinematicCamera.timeline.transitionShort')}</span>
        <select
          aria-label={t('settings.cinematicCamera.timeline.transitionAria')}
          value={keyframe.easing}
          onChange={(e) => onChangeEasing(e.target.value as CinematicKeyframeEasing)}
          className="rounded border border-[var(--evergreen)]/25 bg-[var(--canvas)] px-1.5 py-0.5 text-[11px] text-[var(--evergreen)]"
        >
          <option value="smooth">{t('settings.cinematicCamera.easingSmooth')}</option>
          <option value="linear">{t('settings.cinematicCamera.easingLinear')}</option>
          <option value="hold">{t('settings.cinematicCamera.easingHold')}</option>
        </select>
      </label>

      <div className="ml-auto flex items-center gap-1.5">
        <button
          type="button"
          title={t('settings.cinematicCamera.timeline.updateViewTitle')}
          onClick={onUseCurrentMapView}
          className="inline-flex items-center gap-1 rounded-md border border-[var(--evergreen)]/30 bg-[var(--canvas)] px-2 py-1 text-[11px] font-medium text-[var(--evergreen)] hover:border-[var(--trail-orange)] hover:text-[var(--trail-orange)]"
        >
          <Crosshair className="h-3 w-3" />
          {t('settings.cinematicCamera.timeline.updateView')}
        </button>
        <button
          type="button"
          aria-label={t('settings.cinematicCamera.delete')}
          title={t('settings.cinematicCamera.timeline.deleteShotTitle')}
          onClick={onDelete}
          className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-[var(--canvas)] px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50"
        >
          <Trash2 className="h-3 w-3" />
          {t('settings.cinematicCamera.delete')}
        </button>
        <button
          type="button"
          aria-label={t('settings.cinematicCamera.timeline.closeInspector')}
          onClick={onClose}
          className="rounded p-1 text-[var(--evergreen-60)] hover:bg-[var(--evergreen)]/10 hover:text-[var(--evergreen)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
