import { useRef, useState } from 'react';
import { Clapperboard, Loader2, X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useI18n } from '@/i18n/useI18n';
import { ACTION_CLIP_SHARES, loadActionClip } from '@/utils/actionClip';

const SIZE_LABELS = ['export.clipSmall', 'export.clipMedium', 'export.clipLarge'] as const;

export function ActionClipSettings({ disabled }: { disabled: boolean }) {
  const { t } = useI18n();
  const clip = useAppStore((state) => state.actionClip);
  const setActionClip = useAppStore((state) => state.setActionClip);
  const inputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const pick = async (file: File) => {
    setLoading(true);
    setFailed(false);
    try {
      const loaded = await loadActionClip(file);
      setActionClip({ ...loaded, share: useAppStore.getState().actionClip?.share ?? 0.5 });
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <section aria-label={t('export.clipTitle')} className="space-y-2.5 rounded-xl border border-[var(--evergreen)]/15 bg-[var(--evergreen)]/[0.03] p-3 text-[var(--evergreen)]">
      <div>
        <h3 className="text-sm font-semibold">{t('export.clipTitle')}</h3>
        <p className="mt-0.5 text-xs leading-5 text-[var(--evergreen-60)]">{t(clip ? 'export.clipActiveHint' : 'export.clipHint')}</p>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="video/*,.mp4,.m4v,.webm,.mov"
        className="hidden"
        aria-label={t('export.clipChoose')}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void pick(file);
        }}
      />
      {clip && (
        <>
          <div className="flex items-center gap-2 text-xs">
            <span className="min-w-0 flex-1 truncate font-semibold" title={clip.name}>{clip.name}</span>
            <button type="button" disabled={disabled} onClick={() => setActionClip(null)} aria-label={t('export.clipRemove')} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md hover:bg-[var(--evergreen)]/10 disabled:opacity-40">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="flex overflow-hidden rounded-lg border border-[var(--evergreen)]/20" role="group" aria-label={t('export.clipSize')}>
            {ACTION_CLIP_SHARES.map((share, index) => (
              <button
                key={share}
                type="button"
                disabled={disabled}
                aria-pressed={clip.share === share}
                onClick={() => setActionClip({ ...clip, share })}
                className={`min-h-10 flex-1 px-2 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${clip.share === share ? 'bg-[var(--evergreen)] text-[var(--canvas)]' : 'hover:bg-[var(--evergreen)]/5'}`}
              >
                {t(SIZE_LABELS[index])}
              </button>
            ))}
          </div>
        </>
      )}
      <button type="button" disabled={disabled || loading} onClick={() => inputRef.current?.click()} className="tr-btn tr-btn-secondary flex w-full items-center justify-center gap-2 py-2 text-xs disabled:opacity-50">
        {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />}
        {t(clip ? 'export.clipReplace' : 'export.clipChoose')}
      </button>
      {failed && <p role="alert" className="text-xs text-red-700">{t('export.clipUnsupported')}</p>}
    </section>
  );
}
