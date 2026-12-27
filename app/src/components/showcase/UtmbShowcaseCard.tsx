import { useState } from 'react';
import { ExternalLink, Play } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
import { trackEvent } from '@/utils/analytics';

export const UTMB_SHOWCASE_VIDEO_ID = 'X8dm7YNHsq4';
export const UTMB_SHOWCASE_YOUTUBE_URL = `https://www.youtube.com/watch?v=${UTMB_SHOWCASE_VIDEO_ID}`;
export const UTMB_SHOWCASE_EMBED_URL = `https://www.youtube-nocookie.com/embed/${UTMB_SHOWCASE_VIDEO_ID}?autoplay=1&rel=0`;
const UTMB_SHOWCASE_POSTER = '/media/images/seo/utmb-1440p-showcase-poster.jpg';

interface UtmbShowcaseCardProps {
  variant?: 'hero' | 'compact';
  location?: string;
}

/** A poster that loads the YouTube player only after a click. */
export function UtmbShowcaseCard({ variant = 'hero', location = 'tutorial' }: UtmbShowcaseCardProps) {
  const { t } = useI18n();
  const [playing, setPlaying] = useState(false);
  const compact = variant === 'compact';

  const handlePlay = () => {
    setPlaying(true);
    trackEvent('showcase_video_played', {
      video_id: UTMB_SHOWCASE_VIDEO_ID,
      showcase_location: location,
    });
  };

  const player = (
    <div className={`relative aspect-video w-full overflow-hidden bg-[#101713] ${compact ? '' : 'rounded-xl border border-white/15'}`}>
      {playing ? (
        <iframe
          className="h-full w-full"
          src={UTMB_SHOWCASE_EMBED_URL}
          title={t('showcase.title')}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
        />
      ) : (
        <button
          type="button"
          onClick={handlePlay}
          aria-label={t('showcase.playLabel')}
          className="group relative block h-full w-full cursor-pointer text-left"
        >
          <img src={UTMB_SHOWCASE_POSTER} alt="" loading="lazy" className="h-full w-full object-cover" />
          <span className="absolute inset-0 flex items-center justify-center bg-black/15 transition-colors group-hover:bg-black/25">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--trail-orange)] text-white shadow-lg">
              <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden="true" />
            </span>
          </span>
        </button>
      )}
    </div>
  );

  if (compact) {
    return (
      <div className="overflow-hidden rounded-xl border border-[var(--evergreen)]/15 bg-white">
        {player}
        <div className="p-3">
          <p className="text-sm font-semibold text-[var(--evergreen)]">{t('showcase.title')}</p>
          <p className="mt-0.5 text-xs leading-5 text-[var(--evergreen-60)]">{t('showcase.summary')}</p>
          <a
            href={UTMB_SHOWCASE_YOUTUBE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-[var(--trail-orange)] hover:underline"
          >
            {t('showcase.watch')}
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        </div>
      </div>
    );
  }

  return (
    <figure className="mb-6 rounded-[1.5rem] border border-[var(--evergreen)]/15 bg-[linear-gradient(160deg,var(--evergreen),#223428)] text-[var(--canvas)] shadow-sm">
      <div className="grid items-center gap-6 p-5 lg:grid-cols-[1.35fr_0.85fr] lg:p-6">
        {player}
        <figcaption>
          <span className="inline-flex rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-white/80">
            {t('showcase.badge')}
          </span>
          <h3 className="mt-3 text-xl font-bold leading-tight text-white">{t('showcase.title')}</h3>
          <p className="mt-2 text-sm leading-6 text-white/80">{t('showcase.description')}</p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            {!playing && (
              <button
                type="button"
                onClick={handlePlay}
                className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-[var(--trail-orange)] px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90"
              >
                <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                {t('showcase.play')}
              </button>
            )}
            <a
              href={UTMB_SHOWCASE_YOUTUBE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/25 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/10"
            >
              {t('showcase.watch')}
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </figcaption>
      </div>
    </figure>
  );
}
