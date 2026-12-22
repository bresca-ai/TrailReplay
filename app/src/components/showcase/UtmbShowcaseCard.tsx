import { useState } from 'react';
import { ExternalLink, Play } from 'lucide-react';
import { trackEvent } from '@/utils/analytics';

export const UTMB_SHOWCASE_VIDEO_ID = 'X8dm7YNHsq4';
export const UTMB_SHOWCASE_YOUTUBE_URL = `https://www.youtube.com/watch?v=${UTMB_SHOWCASE_VIDEO_ID}`;
export const UTMB_SHOWCASE_EMBED_URL = `https://www.youtube-nocookie.com/embed/${UTMB_SHOWCASE_VIDEO_ID}?autoplay=1&rel=0`;
const UTMB_SHOWCASE_POSTER = '/media/images/seo/utmb-1440p-showcase-poster.jpg';

interface UtmbShowcaseCardProps {
  variant?: 'hero' | 'compact';
  location?: string;
}

export function UtmbShowcaseCard({
  variant = 'hero',
  location = 'tutorial',
}: UtmbShowcaseCardProps) {
  const [playing, setPlaying] = useState(false);

  const handlePlay = () => {
    setPlaying(true);
    trackEvent('showcase_video_played', {
      video_id: UTMB_SHOWCASE_VIDEO_ID,
      showcase_location: location,
    });
  };

  if (variant === 'compact') {
    return (
      <div className="overflow-hidden rounded-xl border border-[var(--evergreen)]/15 bg-white shadow-xs">
        <div className="relative aspect-video w-full bg-[#101713]">
          {playing ? (
            <iframe
              className="h-full w-full"
              src={UTMB_SHOWCASE_EMBED_URL}
              title="UTMB Mont-Blanc 171 km in 3D (1440p) — Made with TrailReplay"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          ) : (
            <button
              type="button"
              onClick={handlePlay}
              aria-label="Play UTMB Mont-Blanc 171 km 3D showcase video"
              className="group relative block h-full w-full cursor-pointer text-left"
            >
              <img
                src={UTMB_SHOWCASE_POSTER}
                alt="UTMB Mont-Blanc 171 km in 3D — Made with TrailReplay"
                loading="lazy"
                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
              />
              <span className="absolute inset-0 flex items-center justify-center bg-black/15 transition-colors group-hover:bg-black/25">
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--trail-orange)] text-white shadow-lg transition-transform group-hover:scale-105">
                  <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden="true" />
                </span>
              </span>
            </button>
          )}
        </div>
        <div className="p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex rounded-full bg-[var(--trail-orange-15)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--trail-orange)]">
              1440p 3D Showcase
            </span>
            <a
              href={UTMB_SHOWCASE_YOUTUBE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--trail-orange)] hover:underline"
            >
              YouTube
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>
          <p className="mt-1.5 text-sm font-semibold text-[var(--evergreen)]">
            UTMB Mont-Blanc 171 km in 3D
          </p>
          <p className="mt-0.5 text-xs leading-5 text-[var(--evergreen-60)]">
            See what you can create with TrailReplay: 4-min 1440p flyover across France, Italy &amp; Switzerland with geotagged photos and live elevation.
          </p>
        </div>
      </div>
    );
  }

  return (
    <figure className="mb-6 overflow-hidden rounded-[1.35rem] border border-[var(--evergreen)]/15 bg-[linear-gradient(160deg,var(--evergreen),#1e2f24)] text-[var(--canvas)] shadow-sm">
      <div className="grid items-center gap-6 p-5 lg:grid-cols-[1.35fr_0.85fr] lg:p-6">
        <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-white/15 bg-[#101713] shadow-lg">
          {playing ? (
            <iframe
              className="h-full w-full"
              src={UTMB_SHOWCASE_EMBED_URL}
              title="UTMB Mont-Blanc 171 km in 3D (1440p) — Made with TrailReplay"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          ) : (
            <button
              type="button"
              onClick={handlePlay}
              aria-label="Play UTMB Mont-Blanc 171 km 3D showcase video"
              className="group relative block h-full w-full cursor-pointer text-left"
            >
              <img
                src={UTMB_SHOWCASE_POSTER}
                alt="UTMB Mont-Blanc 171 km in 3D — Made with TrailReplay"
                loading="lazy"
                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
              />
              <span className="absolute inset-0 flex items-center justify-center bg-black/15 transition-colors group-hover:bg-black/25">
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--trail-orange)] text-white shadow-xl transition-transform group-hover:scale-105">
                  <Play className="ml-0.5 h-6 w-6 fill-current" aria-hidden="true" />
                </span>
              </span>
            </button>
          )}
        </div>
        <figcaption className="flex flex-col">
          <span className="inline-flex w-fit rounded-full bg-[var(--trail-orange)]/20 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#ffb499]">
            Featured 1440p Export
          </span>
          <h3 className="mt-3 text-xl font-bold leading-tight text-white">
            UTMB Mont-Blanc 171 km — Full 3D Flyover
          </h3>
          <p className="mt-2 text-sm leading-6 text-white/80">
            Rendered 100% with TrailReplay in 1440p Studio quality: 3-country colour-coded track across France, Italy &amp; Switzerland, geotagged alpine photos, moving annotations, and live elevation profile.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            {!playing && (
              <button
                type="button"
                onClick={handlePlay}
                className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-[var(--trail-orange)] px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90"
              >
                <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                Play preview
              </button>
            )}
            <a
              href={UTMB_SHOWCASE_YOUTUBE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/25 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/10"
            >
              Watch in 1440p on YouTube
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </figcaption>
      </div>
    </figure>
  );
}
