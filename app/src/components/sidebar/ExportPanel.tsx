import { Instagram } from '@/components/icons/brandIcons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { useI18n } from '@/i18n/useI18n';
import { useProjectFile } from '@/hooks/useProjectFile';
import { ActionClipSettings } from './export/ActionClipSettings';
import { CloudRenderCard } from './export/CloudRenderCard';
import { isHeadlessRenderMode, registerHeadlessExportStarter } from '@/utils/headlessRenderBridge';
import { getResolution } from './export/exportConfig';
import { VideoSettingsInline } from './export/VideoSettingsInline';
import { useVideoExportRecorder } from './export/useVideoExportRecorder';
import { isValidDeliveryEmail, localStudioDownload } from './export/studioDelivery';
import { SocialSharePanel } from './export/SocialSharePanel';
import { useSocialShareExport } from './export/useSocialShareExport';
import { AlertTriangle, Check, Download, Film, ImageIcon, Loader2, Save, X } from 'lucide-react';
import type { SocialShareAspectRatio } from '@/types';

export function ExportPanel() {
  const { t } = useI18n();
  const videoExportSettings = useAppStore((state) => state.videoExportSettings);
  const setVideoExportSettings = useAppStore((state) => state.setVideoExportSettings);
  const setSocialShareSettings = useAppStore((state) => state.setSocialShareSettings);
  const coverPreviewUrl = useAppStore((state) => state.videoCoverImageUrl);
  const setCoverPreviewUrl = useAppStore((state) => state.setVideoCoverImageUrl);
  const playback = useAppStore((state) => state.playback);
  const exportMode = useAppStore((state) => state.exportSubMode);
  const showReelsOverlay = useAppStore((state) => state.showReelsOverlay);
  const setShowReelsOverlay = useAppStore((state) => state.setShowReelsOverlay);
  const setExportMode = useAppStore((state) => state.setExportSubMode);
  const tracks = useAppStore((state) => state.tracks);
  const hasRenderableTrack = tracks.some((track) => track.visible && track.points.length >= 2);
  const canExportJourney = hasRenderableTrack && playback.totalDuration > 0;
  const hasActionClip = useAppStore((state) => state.actionClip !== null);
  const isAppExporting = useAppStore((state) => state.isExporting);
  const journeyName = useAppStore((state) => state.journey?.name);
  const updateJourneyName = useAppStore((state) => state.updateJourneyName);
  const studioDeliveryEmail = useAppStore((state) => state.studioDeliveryEmail);
  const setStudioDeliveryEmail = useAppStore((state) => state.setStudioDeliveryEmail);
  const [marketingConsent, setMarketingConsent] = useState(false);
  const [consentDefaultsLoaded, setConsentDefaultsLoaded] = useState(false);
  const [alsoSaveProject, setAlsoSaveProject] = useState(true);
  const consentTouchedRef = useRef(false);
  const autoSavedBlobRef = useRef<Blob | null>(null);
  const { saveProject, isSaving } = useProjectFile();

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    fetch('/api/consent-defaults', { signal: controller.signal })
      .then(async (response) => response.ok ? response.json() : null)
      .then((body: unknown) => {
        if (!consentTouchedRef.current && body && typeof body === 'object') {
          const defaults = body as { marketingPreTicked?: unknown };
          setMarketingConsent(defaults.marketingPreTicked === true);
        }
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        // Consent defaults fail closed: the optional box remains unticked.
      })
      .finally(() => {
        if (active) setConsentDefaultsLoaded(true);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const {
    estimatedSize,
    estimatedDurationMs,
    exportError,
    exportProgress,
    exportStage,
    exportedBlob,
    exportedVideoSettings,
    handleCancelExport,
    handleDownload,
    handleStartExport,
    isExporting,
    mp4Supported,
    resetExportResult,
    slowExportEta,
    studioDeliveryError,
    studioDeliveryStatus,
    studioSupported,
  } = useVideoExportRecorder({
    studioDelivery: {
      email: studioDeliveryEmail,
      marketingConsent,
    },
    coverImageUrl: videoExportSettings.includeCover ? coverPreviewUrl : null,
  });

  useEffect(() => {
    registerHeadlessExportStarter(() => {
      void handleStartExport();
    });
    return () => registerHeadlessExportStarter(null);
  }, [handleStartExport]);
  const studioEmailValid = localStudioDownload || isValidDeliveryEmail(studioDeliveryEmail);
  const coverMode = videoExportSettings.includeCover;
  // One renderer owns the preview across both tabs, including in-flight edits.
  const socialExport = useSocialShareExport(exportMode === 'image' || (coverMode && !coverPreviewUrl), exportMode === 'image', coverMode);
  const coverAspectRatio = videoExportSettings.aspectRatio;
  const receiveCoverPoster = useCallback((url: string) => setCoverPreviewUrl(url), [setCoverPreviewUrl]);
  const openCoverEditor = () => {
    setVideoExportSettings({ includeCover: true });
    setSocialShareSettings({ aspectRatio: coverAspectRatio });
    setExportMode('image');
  };
  const returnToVideo = () => {
    setExportMode('video');
  };
  const changeCoverAspectRatio = (ratio: SocialShareAspectRatio) => {
    setCoverPreviewUrl(null);
    setVideoExportSettings({
      aspectRatio: ratio,
      resolution: getResolution(videoExportSettings.quality, ratio),
    });
    setSocialShareSettings({ aspectRatio: ratio });
  };

  // The Instagram share prompt used to be a small card buried in the
  // scrollable sidebar (easy to miss). Surface it as a centered overlay
  // instead — much harder not to notice right when the export finishes.
  // Re-arming `shareModalDismissed` when `exportedBlob` changes identity (a
  // new export just finished) directly in the render body — rather than in
  // a useEffect — is React's recommended pattern for resetting state in
  // response to a prop/value change: https://react.dev/learn/you-might-not-need-an-effect
  const [shareModalDismissed, setShareModalDismissed] = useState(false);
  const [acknowledgedBlob, setAcknowledgedBlob] = useState<Blob | null>(null);
  if (exportedBlob !== acknowledgedBlob) {
    setAcknowledgedBlob(exportedBlob);
    setShareModalDismissed(false);
  }
  const showShareModal = Boolean(exportedBlob)
    && !isExporting
    && studioDeliveryStatus === 'idle'
    && !shareModalDismissed;

  useEffect(() => {
    if (
      !exportedBlob
      || isExporting
      || !alsoSaveProject
      || isHeadlessRenderMode()
      || autoSavedBlobRef.current === exportedBlob
      || tracks.length === 0
    ) {
      return;
    }
    autoSavedBlobRef.current = exportedBlob;
    void saveProject('sidebar');
  }, [alsoSaveProject, exportedBlob, isExporting, saveProject, tracks.length]);

  return (
    <div className="space-y-4">
      {exportMode === 'image' ? (
        <div className="space-y-3">
          <button
            type="button"
            onClick={returnToVideo}
            disabled={isAppExporting}
            className="flex items-center gap-1.5 text-xs font-semibold text-[var(--evergreen)] hover:text-[var(--trail-orange)] transition-colors"
          >
            ← {t('imageExport.modeVideo')}
          </button>
          <SocialSharePanel
            exportController={socialExport}
            coverMode={coverMode}
            aspectRatioOverride={coverMode ? coverAspectRatio : undefined}
            onAspectRatioChange={coverMode ? changeCoverAspectRatio : undefined}
            onPosterReady={coverMode ? receiveCoverPoster : undefined}
            onUseCover={returnToVideo}
          />
        </div>
      ) : (
        <>
          <VideoSettingsInline
            showReelsOverlay={showReelsOverlay} onShowReelsOverlayChange={setShowReelsOverlay}
            settings={exportedBlob && exportedVideoSettings ? exportedVideoSettings : videoExportSettings} onChange={setVideoExportSettings} disabled={isExporting || !!exportedBlob}
            mp4Supported={mp4Supported} studioSupported={studioSupported} estimatedSize={estimatedSize}
            durationSeconds={Math.round(estimatedDurationMs / 1000)} studioDeliveryEmail={studioDeliveryEmail}
            onStudioDeliveryEmailChange={setStudioDeliveryEmail} marketingConsent={marketingConsent} consentDefaultsLoaded={consentDefaultsLoaded}
            onMarketingConsentChange={(checked) => { consentTouchedRef.current = true; setMarketingConsent(checked); }} t={t}
          />
          {exportedBlob && !isExporting && <p className="text-xs text-[var(--evergreen-60)]">{t('export.resultSettingsLocked')}</p>}

          {!exportedBlob && <ActionClipSettings disabled={isExporting} />}

          {(!exportedBlob || videoExportSettings.includeCover) && (
            <div className="rounded-xl border border-[var(--evergreen)]/15 bg-[var(--evergreen)]/[0.03] p-3 text-[var(--evergreen)]">
              <label className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={videoExportSettings.includeCover}
                  disabled={isExporting || !!exportedBlob}
                  onChange={(event) => {
                    if (event.target.checked) openCoverEditor();
                    else {
                      setVideoExportSettings({ includeCover: false });
                      setCoverPreviewUrl(null);
                    }
                  }}
                  className="mt-0.5 h-4 w-4 accent-[var(--trail-orange)]"
                />
                <span>
                  <span className="block text-sm font-semibold">{t('export.addVideoCover')}</span>
                  <span className="mt-0.5 block text-xs leading-5 text-[var(--evergreen-60)]">{t('export.addVideoCoverHint')}</span>
                </span>
              </label>
              {videoExportSettings.includeCover && coverPreviewUrl && (
                <div className="mt-3 flex items-center gap-3 rounded-lg border border-[var(--evergreen)]/10 bg-white/70 p-2">
                  <img
                    src={coverPreviewUrl}
                    alt={t('imageExport.videoCover')}
                    className="max-h-36 w-auto max-w-24 shrink-0 rounded-md object-contain shadow-sm"
                  />
                  <span className="text-xs leading-5 text-[var(--evergreen-60)]">{t('imageExport.videoCoverHint')}</span>
                </div>
              )}
              {videoExportSettings.includeCover && !isExporting && !exportedBlob ? (
                <button type="button" onClick={openCoverEditor} className="tr-btn tr-btn-secondary mt-3 flex w-full items-center justify-center gap-2 py-2 text-xs">
                  <ImageIcon className="h-3.5 w-3.5" />
                  {coverPreviewUrl ? t('export.editVideoCover') : t('export.designVideoCover')}
                </button>
              ) : null}
            </div>
          )}

          {!isExporting && !exportedBlob && (
            <div className="space-y-2.5">
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--evergreen)]/12 bg-[var(--evergreen)]/[0.02] px-3 py-2.5 text-[var(--evergreen)] transition-colors hover:bg-[var(--evergreen)]/[0.04]">
                <input
                  type="checkbox"
                  checked={alsoSaveProject}
                  onChange={(event) => setAlsoSaveProject(event.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--trail-orange)]"
                />
                <span>
                  <span className="block text-xs font-semibold">{t('export.alsoSaveProject')}</span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-[var(--evergreen-60)]">{t('export.alsoSaveProjectHint')}</span>
                </span>
              </label>

              <button
                onClick={handleStartExport}
                disabled={!canExportJourney
                  || (videoExportSettings.includeCover && (!coverPreviewUrl || socialExport.isRendering))
                  || (videoExportSettings.qualityMode === 'studio' && !studioEmailValid)}
                className="w-full tr-btn tr-btn-primary flex items-center justify-center gap-2 py-3 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Film className="w-5 h-5" />
                {t('export.generateVideo')}
              </button>
            </div>
          )}

          {!isExporting && !exportedBlob && videoExportSettings.includeCover && !coverPreviewUrl ? (
            <p className="text-center text-xs text-[var(--evergreen-60)]">{t('export.designCoverBeforeExport')}</p>
          ) : null}

          {!canExportJourney && !isExporting && (
            <p className="text-xs text-center text-[var(--evergreen-60)]">
              {t('export.needsJourney')}
            </p>
          )}

          {videoExportSettings.qualityMode === 'studio' && !studioEmailValid && !isExporting && (
            <p className="text-xs text-center text-red-700">
              {t('export.studioEmailRequired')}
            </p>
          )}

          {!exportedBlob && studioDeliveryStatus === 'failed' && !isExporting && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <strong>{t('export.deliverySetupFailed')}</strong>
              {studioDeliveryError && <span className="mt-1 block text-xs">{studioDeliveryError}</span>}
            </div>
          )}

          {!isExporting && exportError && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              {exportError}
            </div>
          )}

          {isExporting && (
            <div className="tr-export-progress">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-[var(--evergreen)]">{exportStage}</span>
                <span className="text-sm font-bold text-[var(--trail-orange)]">{Math.round(exportProgress)}%</span>
              </div>

              <div className="tr-progress-bar mb-4">
                <div className="tr-progress-fill" style={{ width: `${exportProgress}%` }} />
              </div>

              <div className="flex items-center gap-2 mb-4 text-sm text-[var(--evergreen)]">
                <div className="w-3 h-3 rounded-full bg-red-500 animate-pulse" />
                {t('export.recordingInProgress')}
              </div>

              {videoExportSettings.qualityMode === 'studio' && (
                <div className="mb-4 flex items-start gap-2 rounded border border-yellow-200 bg-yellow-50 p-2 text-xs text-yellow-800">
                  <AlertTriangle className="mt-0.5 h-3 w-3 flex-shrink-0" />
                  {t('export.studioTabWarning')}
                </div>
              )}

              {slowExportEta && (videoExportSettings.quality !== 'low' || videoExportSettings.fps > 24 || videoExportSettings.qualityMode === 'studio') && (
                <div className="mb-4 space-y-2 rounded border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
                    <span>{t('export.slowExportWarning', { eta: slowExportEta })}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      handleCancelExport();
                      setVideoExportSettings({
                        quality: 'low',
                        fps: 24,
                        qualityMode: 'standard',
                        resolution: getResolution('low', videoExportSettings.aspectRatio),
                      });
                    }}
                    className="w-full rounded bg-amber-700 px-2.5 py-1.5 font-semibold text-white hover:bg-amber-800"
                  >
                    {t('export.switchToFastMode')}
                  </button>
                </div>
              )}

              <button
                onClick={handleCancelExport}
                className="w-full tr-btn tr-btn-secondary flex items-center justify-center gap-2"
              >
                <X className="w-4 h-4" />
                {t('common.cancel')}
              </button>
            </div>
          )}

          {/* The cloud receives the project file, which cannot carry the clip. */}
          {hasActionClip
            ? <p className="text-xs leading-5 text-[var(--evergreen-60)]">{t('export.clipNoCloud')}</p>
            : <CloudRenderCard disabled={isExporting || !canExportJourney} t={t} />}

          {exportedBlob && !isExporting && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-green-600 bg-green-50 p-3 rounded-lg">
                <Check className="w-5 h-5" />
                <span className="font-medium">{t('export.complete')}</span>
              </div>

              {studioDeliveryStatus === 'sent' && (
                <div className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-700">
                  {t('export.deliverySent', { email: studioDeliveryEmail.trim() })}
                </div>
              )}
              {studioDeliveryStatus === 'failed' && (
                <div className="rounded-lg border border-yellow-200 bg-yellow-50 p-3 text-sm text-yellow-800">
                  <strong>{t('export.deliveryFailed')}</strong>
                  {studioDeliveryError && <span className="mt-1 block text-xs">{studioDeliveryError}</span>}
                </div>
              )}

              {(studioDeliveryStatus === 'idle' || studioDeliveryStatus === 'failed') && (
                <button
                  onClick={handleDownload}
                  className="w-full tr-btn tr-btn-primary flex items-center justify-center gap-2"
                >
                  <Download className="w-4 h-4" />
                  {studioDeliveryStatus === 'failed'
                    ? t('export.downloadRecovery')
                    : t('export.downloadAgain')}
                </button>
              )}

              <button onClick={resetExportResult} className="w-full tr-btn tr-btn-secondary">
                {t('export.newExport')}
              </button>
            </div>
          )}

          {showShareModal && (
            <div
              className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
              onClick={() => setShareModalDismissed(true)}
            >
              <div
                className="relative w-full max-w-sm rounded-xl bg-[var(--canvas)] p-6 text-center shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  onClick={() => setShareModalDismissed(true)}
                  className="absolute top-3 right-3 p-1 rounded-full hover:bg-black/5"
                  aria-label={t('common.close')}
                >
                  <X className="w-4 h-4" />
                </button>

                <div className="flex items-center gap-2 justify-center text-green-600 bg-green-50 px-3 py-2 rounded-lg mb-4">
                  <Check className="w-5 h-5" />
                  <span className="font-medium text-sm">{t('export.complete')}</span>
                </div>

                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--trail-orange)] text-white shadow-sm">
                  <Instagram className="w-7 h-7" aria-hidden="true" />
                </div>

                <h4 className="mt-4 text-base font-semibold text-[var(--evergreen)]">
                  {t('export.shareTitle')}
                </h4>
                <p className="mt-2 text-sm leading-6 text-[var(--evergreen-80)]">
                  {t('export.shareBodyBefore')}{' '}
                  <a
                    href="https://www.instagram.com/trailreplay/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-[var(--evergreen)] underline decoration-[var(--trail-orange)] underline-offset-2 hover:text-[var(--trail-orange)]"
                  >
                    @trailreplay
                  </a>{' '}
                  {t('export.shareBodyAfter')}
                </p>
                <p className="mt-3 text-sm font-medium leading-6 text-[var(--evergreen)]">
                  {t('export.shareFeature')}
                </p>

                <button
                  onClick={() => setShareModalDismissed(true)}
                  className="mt-5 w-full tr-btn tr-btn-primary"
                >
                  {t('common.close')}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      <section className="rounded-xl border border-[var(--evergreen)]/12 bg-white/70 p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-3">
        <div className="flex items-start gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--evergreen)]/[0.07] text-[var(--evergreen)]">
            <Save className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[var(--evergreen)]">{t('export.saveProjectTitle')}</h3>
              <span className="shrink-0 rounded-md bg-[var(--evergreen)]/[0.06] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--evergreen-60)]">
                .replay
              </span>
            </div>
            <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--evergreen-60)]">{t('export.saveProjectBody')}</p>
          </div>
        </div>

        <div className="space-y-2 border-t border-[var(--evergreen)]/10 pt-2.5">
          <input
            id="export-project-name"
            type="text"
            aria-label={t('export.projectNameLabel')}
            value={journeyName ?? ''}
            onChange={(event) => updateJourneyName(event.target.value)}
            disabled={!journeyName}
            placeholder={t('export.projectNamePlaceholder')}
            className="w-full rounded-lg border border-[var(--evergreen)]/15 bg-white px-3 py-2 text-xs text-[var(--evergreen)] placeholder:text-[var(--evergreen-60)]/60 focus:border-[var(--trail-orange)] focus:outline-none disabled:opacity-50"
          />
          <button
            type="button"
            onClick={() => saveProject('sidebar')}
            disabled={isAppExporting || isSaving || tracks.length === 0}
            className="tr-btn tr-btn-secondary flex w-full items-center justify-center gap-1.5 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
          >
            {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            {t('sidebar.saveProject')}
          </button>
        </div>
      </section>

    </div>
  );
}
