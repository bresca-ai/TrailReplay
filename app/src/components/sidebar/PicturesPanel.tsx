import { useCallback, useId, useRef, useState } from 'react';
import { useDropzone, type FileRejection } from 'react-dropzone';
import { toast } from 'sonner';
import { useAppStore } from '@/store/useAppStore';
import { setTimelineDraggedPicture } from '@/utils/timelineDragPicture';
import { PLACED_MEDIA_DRAG_TYPE } from '@/utils/pendingMediaPlacement';
import { usePhotos } from '@/hooks/usePhotos';
import { useVideos } from '@/hooks/useVideos';
import { useComputedJourney } from '@/hooks/useComputedJourney';
import { segmentAnchorForRouteDistance } from '@/utils/journeyUtils';
import { isImageFile, isVideoFile } from '@/utils/files';
import { formatDuration } from '@/utils/units';
import { relinkFolder } from '@/utils/relinkFolder';
import { useI18n } from '@/i18n/useI18n';
import { RouteAnnotationsEditor } from './RouteAnnotationsEditor';
import { Play, Trash2, Image as ImageIcon, Video, MapPin, Clock, Settings2, Link2, MessageSquareText } from 'lucide-react';

const DEFAULT_DISPLAY_DURATION = 3000; // 3 seconds

type RelinkFolderKind = 'pictures' | 'videos';

function RelinkFolderButton(props: {
  kind: RelinkFolderKind,
  missing: number,
  startRelink: (kind: RelinkFolderKind) => void
}) {
  const { t } = useI18n();

  return <div className="mt-2 rounded-lg border border-[var(--evergreen)]/15 p-3">
    <label className="flex items-center justify-between gap-3 cursor-pointer"
           title={t('media.relinkFolder.hint')}
    >
      <span className="text-xs text-[var(--evergreen)]">
        {t(`media.relinkFolder.${props.kind}`, { count: props.missing })}
      </span>
      <button
        aria-label={t('media.relinkFolder.hint')}
        onClick={() => props.startRelink(props.kind)}
        className="flex items-center justify-center rounded-lg border border-[var(--trail-orange)]/30 bg-[var(--trail-orange-15)] px-3 py-2 hover:bg-[var(--trail-orange)]/20"
      >
        <Link2 className="w-4 h-4 text-[var(--trail-orange)]" />
      </button>
    </label>
  </div>;
}

export function PicturesPanel() {
  const { t } = useI18n();
  const pictures = useAppStore((state) => state.pictures);
  const videos = useAppStore((state) => state.videos);
  const pendingPhotos = useAppStore((state) => state.pendingPicturePlacements.filter((item) => item.mediaKind !== 'video').length);
  const updateAllPictureDurations = useAppStore((state) => state.updateAllPictureDurations);
  const annotationCount = useAppStore((state) => state.textAnnotations.length);
  const annotationEditorTarget = useAppStore((state) => state.annotationEditorTarget);
  const removePicture = useAppStore((state) => state.removePicture);
  const removeVideo = useAppStore((state) => state.removeVideo);
  const updatePictureDuration = useAppStore((state) => state.updatePictureDuration);
  const updatePictureMetadata = useAppStore((state) => state.updatePictureMetadata);
  const seekToProgress = useAppStore((state) => state.seekToProgress);
  const setSelectedPictureId = useAppStore((state) => state.setSelectedPictureId);
  const relinkPictureFile = useAppStore((state) => state.relinkPictureFile);
  const relinkVideoFile = useAppStore((state) => state.relinkVideoFile);
  const updateVideoPosition = useAppStore((state) => state.updateVideoPosition);
  const playbackProgress = useAppStore((state) => state.playback.progress);
  const { computedJourney, routeDistance } = useComputedJourney();
  const { addPhotos, isProcessing: isProcessingPhotos } = usePhotos();
  const { addVideos, isProcessing: isProcessingVideos } = useVideos();
  const isProcessing = isProcessingPhotos || isProcessingVideos;

  const [activeTab, setActiveTab] = useState<'pictures' | 'videos' | 'annotations'>(
    () => annotationEditorTarget || (annotationCount > 0 && pictures.length + pendingPhotos + videos.length === 0) ? 'annotations' : 'pictures',
  );
  const [editingPicture, setEditingPicture] = useState<string | null>(null);
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const keyboardEdit = useRef(false);
  const revealEditor = useCallback((editor: HTMLDivElement | null) => {
    if (!editor) return;
    // Reveal the actions too. Only a keyboard activation should focus the
    // note immediately, so tapping Edit doesn't summon the on-screen keyboard.
    editor.scrollIntoView?.({ block: 'nearest' });
    if (keyboardEdit.current) editor.querySelector('textarea')?.focus();
    keyboardEdit.current = false;

    // A turn to landscape can leave the focused field below the drawer.
    const keepFocusVisible = () => {
      const field = document.activeElement;
      if (!(field instanceof HTMLElement) || !editor.contains(field)) return;
      const drawer = editor.closest('[data-sidebar-scroll]');
      const target = drawer && editor.offsetHeight <= drawer.clientHeight ? editor : field;
      target.scrollIntoView({ block: 'nearest' });
    };
    window.addEventListener('resize', keepFocusVisible);
    return () => window.removeEventListener('resize', keepFocusVisible);
  }, []);
  const closeEditor = () => {
    setEditingPicture(null);
    editTrigger.current?.focus();
  };
  const [durationValue, setDurationValue] = useState(3);
  const [bulkDuration, setBulkDuration] = useState('3');
  const [descriptionValue, setDescriptionValue] = useState('');
  const relinkFileTargetRef = useRef<{ kind: 'picture' | 'video'; id: string } | null>(null);
  const relinkFolderTargetRef = useRef<{ kind: 'pictures' | 'videos' } | null>(null);
  const relinkFileInputRef = useRef<HTMLInputElement>(null);
  const relinkFolderInputRef = useRef<HTMLInputElement>(null);

  const unlinkedPictures = pictures.filter(picture => picture.isPlaceholder);
  const unlinkedVideos = videos.filter(video => video.isPlaceholder);

  const startFileRelink = (kind: 'picture' | 'video', id: string) => {
    relinkFileTargetRef.current = { kind, id };
    relinkFileInputRef.current?.click();
  };

  const startFolderRelink = (kind: RelinkFolderKind) => {
    relinkFolderTargetRef.current = { kind };
    relinkFolderInputRef.current?.click();
  }

  const handleRelinkFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    const target = relinkFileTargetRef.current;
    relinkFileTargetRef.current = null;
    if (!file || !target) return;

    if (target.kind === 'picture') {
      relinkPictureFile(target.id, [file]);
    } else {
      relinkVideoFile(target.id, [file]);
    }
  };

  const handleRelinkFolderChange = (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    const kind = relinkFolderTargetRef.current?.kind;
    relinkFolderTargetRef.current = null;

    if (!kind || files.length === 0) return;

    if (kind === 'pictures') {
      void relinkFolder(files, unlinkedPictures, kind, (id, file, asset) => {
        // Conversion is asynchronous: the item may have been removed or relinked.
        const picture = useAppStore.getState().pictures.find((entry) => entry.id === id);
        if (!picture?.isPlaceholder) {
          if (asset) URL.revokeObjectURL(asset.url);
          return;
        }
        relinkPictureFile(id, [file], asset);
      });
    } else {
      void relinkFolder(files, unlinkedVideos, kind, (id, file) => {
        relinkVideoFile(id, [file]);
      });
    }
  };

  // Both kinds are accepted whichever tab is open, and each file is routed by
  // what it actually is. Sorting a drop by the open tab meant a video dropped
  // on the Pictures tab — or on the Videos tab, which had no handler at all —
  // disappeared without a word.
  const onDrop = useCallback(async (acceptedFiles: File[]) => {
    const imageFiles = acceptedFiles.filter((file) => isImageFile(file));
    const videoFiles = acceptedFiles.filter((file) => !isImageFile(file) && isVideoFile(file));
    const unsupported = acceptedFiles.filter((file) => !isImageFile(file) && !isVideoFile(file));

    unsupported.forEach((file) => toast.error(t('media.unsupportedFile', { name: file.name })));

    if (imageFiles.length > 0) {
      await addPhotos(imageFiles as unknown as FileList);
    }
    if (videoFiles.length > 0) {
      setActiveTab('videos');
      await addVideos(videoFiles);
    }
  }, [addPhotos, addVideos, t]);

  const onDropRejected = useCallback((rejections: FileRejection[]) => {
    rejections.forEach((rejection) => {
      toast.error(t('media.unsupportedFile', { name: rejection.file.name }));
    });
  }, [t]);

  const pickerId = useId();
  const pickerLabel = activeTab === 'pictures' ? t('media.dragDropPictures') : t('media.dragDropVideos');
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    onDropRejected,
    accept: {
      'image/*': ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.heif'],
      'video/*': ['.mp4', '.m4v', '.webm', '.mov', '.mkv', '.avi'],
    },
    multiple: true,
  });

  const handleSaveDuration = (pictureId: string) => {
    updatePictureDuration(pictureId, durationValue * 1000);
    const picture = pictures.find((entry) => entry.id === pictureId);
    if (picture) updatePictureMetadata(pictureId, picture.title || '', descriptionValue.trim());
    closeEditor();
  };

  const mediaTabs = [
    {
      id: 'pictures' as const,
      count: pictures.length + pendingPhotos,
      icon: ImageIcon,
      label: t('media.picturesTabLabel'),
    },
    {
      id: 'videos' as const,
      count: videos.length,
      icon: Video,
      label: t('media.videosTabLabel'),
    },
    {
      id: 'annotations' as const,
      count: annotationCount,
      icon: MessageSquareText,
      label: t('media.annotationsTabLabel'),
    },
  ];

  // React does not know this attribute, although it is not Chrome-specific anymore
  const folderAttribute = { webkitdirectory: 'true' };

  return (
    <div className="space-y-4">
      <input
        ref={relinkFileInputRef}
        type="file"
        accept="image/*,video/*,.jpg,.jpeg,.png,.gif,.webp,.heic,.heif,.mp4,.m4v,.webm,.mov,.mkv,.avi"
        onChange={handleRelinkFileChange}
        className="hidden"
      />
      <input
        ref={relinkFolderInputRef}
        type="file"
        onChange={handleRelinkFolderChange}
        className="hidden"
        {...folderAttribute}
      />
      {/* Tabs */}
      <div role="group" aria-label={t('sidebar.tabs.pictures')} className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--evergreen)]/15 p-1">
        {mediaTabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;

          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => setActiveTab(tab.id)}
              className={`
                relative flex min-h-11 items-center justify-center gap-1.5 rounded-md px-1 py-2 text-center transition-colors
                ${isActive
                  ? 'bg-[var(--evergreen)] text-[var(--canvas)]'
                  : 'bg-transparent text-[var(--evergreen)] hover:bg-[var(--evergreen)]/10'
                }
              `}
            >
              <Icon className="h-3.5 w-3.5 shrink-0 max-[359px]:hidden" aria-hidden="true" />
              <span className="min-w-0 text-[10px] font-semibold leading-tight max-sm:[overflow-wrap:anywhere]">{tab.label}</span>
              {tab.count > 0 && <span className={`text-[10px] tabular-nums ${isActive ? 'text-[var(--canvas)]/70' : 'text-[var(--evergreen-60)]'}`}>{tab.count}</span>}
            </button>
          );
        })}
      </div>
      
      {/* Upload Area */}
      {activeTab !== 'annotations' && <div
        {...getRootProps({
          role: 'button',
          'aria-label': pickerLabel,
          'aria-describedby': activeTab === 'videos' ? `${pickerId}-browse ${pickerId}-sound` : `${pickerId}-browse`,
        })}
        className={`
          tr-dropzone p-4
          ${isDragActive ? 'border-[var(--trail-orange)] bg-[var(--trail-orange-15)]' : ''}
        `}
      >
        <input {...getInputProps({ 'aria-hidden': true })} />
        {activeTab === 'pictures' ? (
          <ImageIcon className="w-8 h-8 mx-auto mb-2 text-[var(--evergreen-60)]" />
        ) : (
          <Video className="w-8 h-8 mx-auto mb-2 text-[var(--evergreen-60)]" />
        )}
        <p className="text-sm font-medium text-[var(--evergreen)]">
          {isDragActive ? t('media.dropFiles') : pickerLabel}
        </p>
        <p id={`${pickerId}-browse`} className="text-xs text-[var(--evergreen-60)] mt-1">
          {t('media.dropBrowse')}
        </p>
        {activeTab === 'videos' && (
          <p id={`${pickerId}-sound`} className="text-[11px] text-[var(--evergreen-60)] mt-2">{t('media.videoNoSound')}</p>
        )}
      </div>}
      
      {/* Processing */}
      {isProcessing && (
        <div className="flex items-center justify-center gap-2 py-4">
          <div className="w-5 h-5 border-2 border-[var(--trail-orange)] border-t-transparent rounded-full animate-spin" />
          <span className="text-sm text-[var(--evergreen)]">{t('common.processing')}</span>
        </div>
      )}

      {activeTab === 'annotations' && (
        <section aria-label={t('annotations.routeAnnotationsTitle')}>
          <RouteAnnotationsEditor />
        </section>
      )}
      
      {activeTab === 'pictures' && pictures.length + pendingPhotos > 0 && (
        <form className="rounded-lg border border-[var(--evergreen)]/15 bg-[var(--evergreen)]/5 p-3" onSubmit={(event) => {
          event.preventDefault();
          const seconds = Number(bulkDuration);
          if (!Number.isFinite(seconds) || seconds < 0.5 || seconds > 60) return;
          updateAllPictureDurations(seconds * 1000);
          toast.success(t('media.bulkDurationApplied', { count: pictures.length + pendingPhotos }));
        }}>
          <label htmlFor="bulk-picture-duration" className="block text-xs font-semibold text-[var(--evergreen)]">{t('media.bulkDurationTitle')}</label>
          <p className="mt-1 text-[11px] text-[var(--evergreen-60)]">{t('media.bulkDurationHint', { count: pictures.length + pendingPhotos })}</p>
          <div className="mt-2 flex items-center gap-2">
            <input id="bulk-picture-duration" type="number" min="0.5" max="60" step="0.5" required value={bulkDuration} onChange={(event) => setBulkDuration(event.target.value)} className="w-20 rounded border border-[var(--evergreen)]/30 bg-[var(--canvas)] px-2 py-1.5 text-xs" />
            <span className="text-xs text-[var(--evergreen-60)]">{t('media.seconds')}</span>
            <button type="submit" className="ml-auto rounded bg-[var(--evergreen)] px-3 py-1.5 text-xs font-medium text-[var(--canvas)] hover:bg-[var(--evergreen)]/90">{t('media.bulkDurationApply')}</button>
          </div>
        </form>
      )}

      {/* Pictures List */}
      {activeTab === 'pictures' && (
        <div>
          {pictures.length === 0 && pendingPhotos === 0 ? (
            <div className="text-center py-8 text-[var(--evergreen-60)]">
              <p className="text-sm">{t('media.noPictures')}</p>
              <p className="text-xs mt-1">{t('media.noPicturesHint')}</p>
            </div>
          ) : (
            <div className="space-y-2">
              {unlinkedPictures.length > 0 && <RelinkFolderButton kind={'pictures'} missing={unlinkedPictures.length}
                                                                  startRelink={startFolderRelink} />}
              {pictures.map((picture) => (
                <div
                  key={picture.id}
                  role="group"
                  aria-label={picture.file?.name ?? picture.originalFileName}
                  className="tr-journey-segment p-3"
                >
                  <div className="flex items-start gap-3">
                    {/* Thumbnail */}
                    <button
                      type="button"
                      draggable
                      onDragStart={(event) => { event.dataTransfer.setData(PLACED_MEDIA_DRAG_TYPE, JSON.stringify({ kind: 'picture', id: picture.id })); event.dataTransfer.effectAllowed = 'move'; setTimelineDraggedPicture(picture.id); }}
                      onDragEnd={() => setTimelineDraggedPicture(null)}
                      onClick={() => setSelectedPictureId(picture.id)}
                      aria-label={t('media.previewPicture')}
                      className="w-20 h-20 rounded-xl overflow-hidden border border-[var(--evergreen)]/20 flex-shrink-0 focus:outline-none focus:ring-2 focus:ring-[var(--trail-orange)]"
                      title={t('media.previewPicture')}
                    >
                      {picture.isPlaceholder ? (
                        <div
                          className="w-full h-full flex items-center justify-center bg-[var(--evergreen)]/10 text-[var(--evergreen-60)]"
                          title={t('media.placeholderFile')}
                        >
                          <ImageIcon className="w-6 h-6" />
                        </div>
                      ) : (
                        <img
                          src={picture.url}
                          draggable={false}
                          alt={t('media.trailAlt')}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </button>
                    
                    {/* Info */}
                    <div className="flex-1 min-w-0 space-y-2">
                      <div>
                        <p className="text-sm font-medium text-[var(--evergreen)] truncate">
                          {picture.file?.name ?? picture.originalFileName}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {picture.placementSource === 'gps' && picture.lat !== undefined && picture.lon !== undefined && (
                          <span className="text-[10px] bg-green-500 text-white px-1.5 py-0.5 rounded flex items-center gap-0.5">
                            <MapPin className="w-3 h-3" />
                            {t('media.gps')}
                          </span>
                        )}
                        {picture.placementSource === 'timestamp' && (
                          <span className="text-[10px] bg-blue-500 text-white px-1.5 py-0.5 rounded flex items-center gap-0.5">
                            <Clock className="w-3 h-3" />
                            {t('media.timestamp')}
                          </span>
                        )}
                        {picture.placementSource === 'manual' && (
                          <span className="text-[10px] bg-[var(--trail-orange)] text-white px-1.5 py-0.5 rounded flex items-center gap-0.5">
                            {t('media.manual')}
                          </span>
                        )}
                        <span className="text-[11px] bg-[var(--evergreen)]/8 text-[var(--evergreen-60)] px-1.5 py-0.5 rounded">
                          {t('media.percentOfJourney', { percent: (picture.progress * 100).toFixed(0) })}
                        </span>
                      </div>
                      
                      {/* Duration Display */}
                      <div className="flex items-center gap-2 text-xs text-[var(--evergreen)]">
                        <Clock className="w-3 h-3 text-[var(--evergreen-60)]" />
                        <span>
                          {t('media.displayDuration', {
                            seconds: ((picture.displayDuration || DEFAULT_DISPLAY_DURATION) / 1000).toFixed(0),
                          })}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className={`mt-3 grid gap-2 ${picture.isPlaceholder ? 'grid-cols-4' : 'grid-cols-3'}`}>
                    {picture.isPlaceholder && (
                      <button
                        onClick={() => startFileRelink('picture', picture.id)}
                        className="flex items-center justify-center rounded-lg border border-[var(--trail-orange)]/30 bg-[var(--trail-orange-15)] px-3 py-2 hover:bg-[var(--trail-orange)]/20"
                        title={t('media.relinkFile')}
                      >
                        <Link2 className="w-4 h-4 text-[var(--trail-orange)]" />
                      </button>
                    )}
                    <button
                      ref={editingPicture === picture.id ? editTrigger : undefined}
                      onClick={(event) => {
                        keyboardEdit.current = event.detail === 0;
                        setEditingPicture(picture.id);
                        setDurationValue((picture.displayDuration || DEFAULT_DISPLAY_DURATION) / 1000);
                        setDescriptionValue(picture.description || '');
                      }}
                      className="flex items-center justify-center rounded-lg border border-[var(--evergreen)]/15 bg-[var(--evergreen)]/5 px-3 py-2 hover:bg-[var(--evergreen)]/10"
                      title={t('media.editDuration')}
                    >
                      <Settings2 className="w-4 h-4 text-[var(--evergreen-60)]" />
                    </button>
                    <button
                      onClick={() => seekToProgress(picture.progress)}
                      aria-label={t('media.timelineSeek')}
                      className="flex items-center justify-center rounded-lg border border-[var(--evergreen)]/15 bg-[var(--evergreen)]/5 px-3 py-2 hover:bg-[var(--evergreen)]/10"
                    >
                      <Play className="w-4 h-4 text-[var(--evergreen-60)]" />
                    </button>
                    <button
                      onClick={() => removePicture(picture.id)}
                      aria-label={t('common.remove')}
                      className="flex items-center justify-center rounded-lg border border-red-200 bg-red-50 px-3 py-2 hover:bg-red-100"
                    >
                      <Trash2 className="w-4 h-4 text-red-500" />
                    </button>
                  </div>
                  
                  {/* Duration Editor */}
                  {editingPicture === picture.id && (
                    <div ref={revealEditor} className="mt-3 pt-1 sm:pt-3 border-t border-[var(--evergreen)]/10">
                      <label className="mb-1 sm:mb-2 block text-xs text-[var(--evergreen-60)]">
                        {t('media.pictureAnnotationLabel')}
                        <textarea
                          value={descriptionValue}
                          onChange={(event) => setDescriptionValue(event.target.value)}
                          maxLength={120}
                          rows={2}
                          placeholder={t('media.pictureAnnotationHint')}
                          className="mt-1 max-sm:block w-full resize-none rounded-lg border border-[var(--evergreen)]/20 bg-[var(--canvas)] px-3 py-1 sm:py-2 text-sm text-[var(--evergreen)] placeholder:text-[var(--evergreen-60)]/60"
                        />
                      </label>
                      <div className="flex flex-wrap items-center gap-1 sm:gap-2">
                        <span className="hidden sm:block w-full text-xs text-[var(--evergreen-60)]">{t('media.displayFor')}</span>
                        <input
                          type="number"
                          aria-label={`${t('media.displayFor')} ${t('media.seconds')}`}
                          value={durationValue}
                          onChange={(e) => setDurationValue(Math.max(1, parseInt(e.target.value) || 1))}
                          className="w-12 sm:w-16 px-2 py-1.5 text-xs border border-[var(--evergreen)]/30 rounded"
                          min="1"
                          max="60"
                        />
                        <span className="text-xs text-[var(--evergreen-60)] sm:hidden">{t('common.secondsShort')}</span>
                        <span className="hidden text-xs text-[var(--evergreen-60)] sm:block">{t('media.seconds')}</span>
                        <button
                          onClick={() => handleSaveDuration(picture.id)}
                          className="ml-auto min-h-9 sm:min-h-0 px-2 sm:px-3 py-1.5 text-xs bg-[var(--trail-orange)] text-white rounded hover:bg-[var(--trail-orange)]/80"
                        >
                          {t('common.save')}
                        </button>
                        <button
                          onClick={closeEditor}
                          className="min-h-9 sm:min-h-0 px-2 sm:px-3 py-1.5 text-xs bg-[var(--evergreen)]/10 text-[var(--evergreen)] rounded hover:bg-[var(--evergreen)]/20"
                        >
                          {t('common.cancel')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      
      {/* Videos List */}
      {activeTab === 'videos' && (
        <div>
          {videos.length === 0 ? (
            <div className="text-center py-8 text-[var(--evergreen-60)]">
              <p className="text-sm">{t('media.noVideos')}</p>
              <p className="text-xs mt-1">{t('media.noVideosHint')}</p>
            </div>
          ) : (
            <div className="space-y-2">
              {unlinkedVideos.length > 0 &&
                <RelinkFolderButton kind={'videos'} missing={unlinkedVideos.length} startRelink={startFolderRelink} />}

              {videos.map((video) => (
                <div
                  key={video.id}
                  className="tr-journey-segment p-3 flex items-center gap-3"
                >
                  <div draggable onDragStart={(event) => { event.dataTransfer.setData(PLACED_MEDIA_DRAG_TYPE, JSON.stringify({ kind: 'video', id: video.id })); event.dataTransfer.effectAllowed = 'move'; }} className="w-12 h-12 rounded-lg bg-[var(--evergreen)]/10 flex items-center justify-center cursor-grab">
                    <Video className="w-6 h-6 text-[var(--evergreen)]" />
                  </div>
                  
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-sm text-[var(--evergreen)] truncate">
                      {video.file?.name ?? video.originalFileName}
                    </p>
                    <p className="text-xs text-[var(--evergreen-60)]">
                      {t('media.percentOfJourney', { percent: (video.progress * 100).toFixed(0) })}
                      {video.durationSeconds ? ` · ${formatDuration(Math.round(video.durationSeconds))}` : ''}
                    </p>
                    {video.placementSource === 'manual' && (
                      <p className="text-[11px] text-[var(--trail-orange)]">{t('media.videoPlacedManuallyBadge')}</p>
                    )}
                  </div>
                  
                  <div className="flex items-center gap-1">
                    {video.isPlaceholder && (
                      <button
                        onClick={() => startFileRelink('video', video.id)}
                        className="p-1.5 hover:bg-[var(--trail-orange)]/20 text-[var(--trail-orange)] rounded"
                        title={t('media.relinkFile')}
                      >
                        <Link2 className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      onClick={() => {
                        const anchor = computedJourney && segmentAnchorForRouteDistance(computedJourney.segmentTimings, routeDistance);
                        updateVideoPosition(video.id, playbackProgress, anchor ? {
                          routeDistance, routeSegmentId: anchor.segmentId, routeSegmentDistance: anchor.segmentDistance,
                        } : undefined);
                      }}
                      className="p-1.5 hover:bg-[var(--evergreen)]/10 rounded"
                      title={t('media.videoMoveToPlayhead')}
                    >
                      <MapPin className="w-4 h-4 text-[var(--evergreen-60)]" />
                    </button>
                    <button
                      onClick={() => seekToProgress(video.progress)}
                      className="p-1.5 hover:bg-[var(--evergreen)]/10 rounded"
                      title={t('media.videoSeekTo')}
                    >
                      <Play className="w-4 h-4 text-[var(--evergreen-60)]" />
                    </button>
                    <button
                      onClick={() => removeVideo(video.id)}
                      className="p-1.5 hover:bg-red-100 text-red-500 rounded"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
