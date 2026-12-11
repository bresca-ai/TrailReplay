import {
  cloneElement,
  type Dispatch,
  type PropsWithChildren,
  type ReactElement,
  type SetStateAction,
  useState,
} from 'react';
import { ChevronDown, ChevronUp, Compass, Navigation2 } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
import { trackEvent } from '@/utils/analytics';
import type { CameraSettings } from '@/types';

export type DraftPose = { bearingDeg: number; pitchDeg: number; zoom: number };
type ElementWithClassName = ReactElement<{ className?: string }>;

function styleSliderIcon(icon: ElementWithClassName): ReactElement {
  return cloneElement(icon, {
    className: Array.from(new Set([...(icon.props.className ?? '').split(' '), 'w-3.5', 'h-3.5']))
      .filter(Boolean)
      .join(' '),
  });
}

export function CameraParameter(props: {
  draftPoseProperty: keyof DraftPose;
  min: number;
  max: number;
  step: number;
  draftPoseState: [DraftPose, Dispatch<SetStateAction<DraftPose>>];
  translationKey: string;
  iconDecrease: ElementWithClassName;
  iconIncrease: ElementWithClassName;
  onEdit?: () => void;
}) {
  const { t } = useI18n();
  const [draftPose, setDraftPose] = props.draftPoseState;

  return (
    <div>
      <div className="flex items-baseline justify-between mb-1">
        <p className="text-xs text-[var(--evergreen-60)]">
          {t(`settings.cinematicCamera.${props.translationKey}.value`)}
        </p>
        <output className="text-[10px] tabular-nums text-[var(--evergreen-60)]">
          {draftPose[props.draftPoseProperty].toFixed(1)}
        </output>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            props.onEdit?.();
            setDraftPose((current: DraftPose): DraftPose => ({
              ...current,
              [props.draftPoseProperty]: Math.max(props.min, current[props.draftPoseProperty] - props.step),
            }));
          }}
          aria-label={t(`settings.cinematicCamera.${props.translationKey}.decrease`)}
          className="p-1.5 rounded border border-[var(--evergreen)]/30 text-[var(--evergreen)] hover:border-[var(--trail-orange)] hover:text-[var(--trail-orange)]"
        >
          {styleSliderIcon(props.iconDecrease)}
        </button>
        <input
          type="range"
          min={props.min}
          max={props.max}
          step={1}
          value={draftPose[props.draftPoseProperty]}
          onChange={(e) => {
            props.onEdit?.();
            setDraftPose((current) => ({ ...current, [props.draftPoseProperty]: Number(e.target.value) }));
          }}
          className="flex-1 accent-[var(--trail-orange)]"
        />
        <button
          type="button"
          onClick={() => {
            props.onEdit?.();
            setDraftPose((current: DraftPose): DraftPose => ({
              ...current,
              [props.draftPoseProperty]: Math.min(props.max, current[props.draftPoseProperty] + props.step),
            }));
          }}
          aria-label={t(`settings.cinematicCamera.${props.translationKey}.increase`)}
          className="p-1.5 rounded border border-[var(--evergreen)]/30 text-[var(--evergreen)] hover:border-[var(--trail-orange)] hover:text-[var(--trail-orange)]"
        >
          {styleSliderIcon(props.iconIncrease)}
        </button>
      </div>
    </div>
  );
}

export function Foldable(
  props: PropsWithChildren<{
    headerTranslationKey?: string;
    headerLabel?: string;
    badge?: string;
    showContentInitial?: boolean;
  }>,
) {
  const [showContent, setShowContent] = useState(props.showContentInitial ?? false);
  const { t } = useI18n();
  const label = props.headerLabel ?? (props.headerTranslationKey ? t(`settings.cinematicCamera.${props.headerTranslationKey}`) : '');

  return (
    <div className="rounded-lg border border-[var(--evergreen)]/15 bg-[var(--canvas)] px-2.5 py-2">
      <button
        type="button"
        onClick={() => setShowContent((value) => !value)}
        className="w-full flex items-center justify-between gap-2 text-xs font-medium text-[var(--evergreen)] hover:text-[var(--trail-orange)]"
        aria-expanded={showContent}
      >
        <span className="flex items-center gap-1.5">
          {label}
          {props.badge && (
            <span className="rounded-full bg-[var(--evergreen)]/10 px-1.5 py-0.2 text-[10px] font-normal text-[var(--evergreen-60)]">
              {props.badge}
            </span>
          )}
        </span>
        {showContent ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
      </button>
      {showContent && <div className="mt-2.5 space-y-2.5">{props.children}</div>}
    </div>
  );
}

export function AutomaticFlightStyleControls({
  cameraSettings,
  setCameraSettings,
}: {
  cameraSettings: CameraSettings;
  setCameraSettings: (settings: Partial<CameraSettings>) => void;
}) {
  const { t } = useI18n();
  const hasFlightOverrides = (cameraSettings.cinematicZoomOffset ?? 0) !== 0 || (cameraSettings.cinematicPitchOffset ?? 0) !== 0;

  return (
    <Foldable
      headerTranslationKey="flightStyleTitle"
      badge={hasFlightOverrides ? t('settings.cinematicCamera.flightStyleCustom') : t('settings.cinematicCamera.flightStyleAuto')}
    >
      {hasFlightOverrides && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setCameraSettings({ cinematicZoomOffset: 0, cinematicPitchOffset: 0 })}
            className="text-[11px] underline text-[var(--evergreen-60)] hover:text-[var(--trail-orange)]"
          >
            {t('settings.cinematicCamera.flightStyleReset')}
          </button>
        </div>
      )}
      <label className="block space-y-1">
        <div className="flex items-center justify-between text-xs text-[var(--evergreen)]">
          <span>{t('settings.cinematicCamera.flightTilt')}</span>
          <span className="text-[11px] tabular-nums text-[var(--evergreen-60)]">
            {(cameraSettings.cinematicPitchOffset ?? 0) === 0
              ? t('settings.cinematicCamera.flightStyleAuto')
              : `${(cameraSettings.cinematicPitchOffset ?? 0) > 0 ? '+' : ''}${cameraSettings.cinematicPitchOffset}°`}
          </span>
        </div>
        <input
          type="range"
          min={-20}
          max={15}
          step={1}
          value={cameraSettings.cinematicPitchOffset ?? 0}
          onChange={(e) => setCameraSettings({ cinematicPitchOffset: Number(e.target.value) })}
          className="w-full accent-[var(--trail-orange)]"
        />
        <div className="flex justify-between text-[10px] text-[var(--evergreen-60)]">
          <span>{t('settings.cinematicCamera.flightTiltHigher')}</span>
          <span>{t('settings.cinematicCamera.flightTiltLower')}</span>
        </div>
      </label>
      <label className="block space-y-1">
        <div className="flex items-center justify-between text-xs text-[var(--evergreen)]">
          <span>{t('settings.cinematicCamera.flightZoom')}</span>
          <span className="text-[11px] tabular-nums text-[var(--evergreen-60)]">
            {(cameraSettings.cinematicZoomOffset ?? 0) === 0
              ? t('settings.cinematicCamera.flightZoomAuto')
              : `${(cameraSettings.cinematicZoomOffset ?? 0) > 0 ? '+' : ''}${(cameraSettings.cinematicZoomOffset ?? 0).toFixed(1)}`}
          </span>
        </div>
        <input
          type="range"
          min={-1.5}
          max={1.5}
          step={0.1}
          value={cameraSettings.cinematicZoomOffset ?? 0}
          onChange={(e) => setCameraSettings({ cinematicZoomOffset: Number(e.target.value) })}
          className="w-full accent-[var(--trail-orange)]"
        />
        <div className="flex justify-between text-[10px] text-[var(--evergreen-60)]">
          <span>{t('settings.cinematicCamera.flightZoomFarther')}</span>
          <span>{t('settings.cinematicCamera.flightZoomCloser')}</span>
        </div>
      </label>
      <label className="block space-y-1 border-t border-[var(--evergreen)]/10 pt-2">
        <div className="flex items-center justify-between text-xs text-[var(--evergreen)]">
          <span>{t('settings.cameraStability.title')}</span>
          <span className="text-[11px] tabular-nums text-[var(--evergreen-60)]">
            {Math.round(cameraSettings.cameraStability * 100)}%
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={cameraSettings.cameraStability}
          onChange={(e) => {
            const value = Number(e.target.value);
            setCameraSettings({ cameraStability: value });
            trackEvent('settings_changed', { setting_name: 'camera_stability', setting_value: value });
          }}
          className="w-full accent-[var(--trail-orange)]"
        />
        <div className="flex justify-between text-[10px] text-[var(--evergreen-60)]">
          <span>{t('settings.cameraStability.stable')}</span>
          <span>{t('settings.cameraStability.reactive')}</span>
        </div>
      </label>
    </Foldable>
  );
}

export function KeyboardControlsGuide() {
  const { t } = useI18n();
  return (
    <Foldable headerTranslationKey="keyboardTitle">
      <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
        {[
          { keys: [t('settings.cinematicCamera.keySpace')], label: t('settings.cinematicCamera.keyboardPause') },
          { keys: ['A', 'D'], label: t('settings.cinematicCamera.keyboardTurn') },
          { keys: ['W', 'S'], label: t('settings.cinematicCamera.keyboardTilt') },
          { keys: ['R', 'F'], label: t('settings.cinematicCamera.keyboardDistance') },
          { keys: ['Enter'], label: t('settings.cinematicCamera.keyboardSave'), accent: true },
        ].map(({ keys, label, accent }) => (
          <div key={label} className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <span className="flex shrink-0 items-center gap-1">
              {keys.map((key) => (
                <kbd
                  key={key}
                  className={`inline-flex min-h-6 min-w-6 items-center justify-center rounded-md border px-1.5 font-mono text-[10px] font-bold shadow-[0_2px_0_rgba(25,45,34,0.16)] ${
                    accent
                      ? 'border-[var(--trail-orange)]/40 bg-[var(--trail-orange-15)] text-[var(--trail-orange)]'
                      : 'border-[var(--evergreen)]/20 bg-[var(--evergreen)]/5 text-[var(--evergreen)]'
                  }`}
                >
                  {key}
                </kbd>
              ))}
            </span>
            <span className="text-[11px] leading-tight text-[var(--evergreen-60)]">{label}</span>
          </div>
        ))}
      </div>
      <p className="border-t border-[var(--evergreen)]/10 pt-2 text-[10px] leading-relaxed text-[var(--evergreen-60)]">
        {t('settings.cinematicCamera.keyboardHint')}
      </p>
    </Foldable>
  );
}

export function DirectionModeGuide() {
  const { t } = useI18n();
  return (
    <Foldable headerTranslationKey="directionGuide">
      <div className="grid gap-2">
        <div className="flex gap-2.5 rounded-md bg-[var(--evergreen)]/5 p-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--trail-orange-15)] text-[var(--trail-orange)]">
            <Navigation2 className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-xs font-semibold text-[var(--evergreen)]">{t('settings.cinematicCamera.frameRoute')}</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--evergreen-60)]">{t('settings.cinematicCamera.referenceRouteHelp')}</p>
          </div>
        </div>
        <div className="flex gap-2.5 rounded-md bg-[var(--evergreen)]/5 p-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--evergreen)]/10 text-[var(--evergreen)]">
            <Compass className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-xs font-semibold text-[var(--evergreen)]">{t('settings.cinematicCamera.frameWorld')}</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--evergreen-60)]">{t('settings.cinematicCamera.referenceWorldHelp')}</p>
          </div>
        </div>
      </div>
    </Foldable>
  );
}
