import { ExternalLink, MonitorX, RefreshCw } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';

const WEBGL2_CHECK_URL = 'https://get.webgl.org/webgl2/';

/**
 * Shown instead of the app when the browser cannot create a WebGL2 context,
 * which MapLibre needs for every map. Without it the map constructor throws
 * and React used to unmount the whole app, leaving a blank page.
 */
export function MapUnavailableScreen() {
  const { t } = useI18n();
  const steps = [t('map.unavailable.stepRestart'), t('map.unavailable.stepAcceleration'), t('map.unavailable.stepOtherBrowser')];

  return (
    <div
      role="alert"
      data-map-unavailable
      className="fixed inset-0 z-[2000] flex items-center justify-center overflow-y-auto bg-[var(--evergreen)] px-4 py-8"
    >
      {/* Faint contour lines, so the screen still reads as a map product. */}
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.07]" preserveAspectRatio="xMidYMid slice" viewBox="0 0 800 600">
        <g fill="none" stroke="#F8F6F0" strokeWidth="1.5">
          {[0, 1, 2, 3, 4, 5, 6].map((ring) => (
            <ellipse key={ring} cx="610" cy="140" rx={60 + ring * 55} ry={40 + ring * 38} transform="rotate(-18 610 140)" />
          ))}
          {[0, 1, 2, 3, 4].map((ring) => (
            <ellipse key={`b${ring}`} cx="140" cy="520" rx={50 + ring * 50} ry={32 + ring * 34} transform="rotate(12 140 520)" />
          ))}
        </g>
        <path d="M60 470 C 200 380, 260 420, 360 330 S 560 220, 700 120" fill="none" stroke="#C1652F" strokeWidth="4" strokeLinecap="round" strokeDasharray="2 14" />
      </svg>

      <div className="relative w-full max-w-md rounded-2xl bg-[var(--canvas)] p-6 text-[var(--evergreen)] shadow-2xl sm:p-8">
        <div className="flex items-center gap-2.5">
          <div className="rounded-lg bg-white p-1 shadow-sm ring-1 ring-[var(--evergreen)]/10">
            <img src="/media/images/simplelogo.png" alt="" className="h-7 w-7 object-contain" />
          </div>
          <div>
            <p className="text-sm font-bold leading-none tracking-[0.02em]">{t('app.title')}</p>
            <p className="mt-1 text-[10px] leading-none text-[var(--evergreen-60)]">{t('app.subtitle')}</p>
          </div>
        </div>

        <div className="mt-7 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--trail-orange-15)] text-[var(--trail-orange)]">
          <MonitorX className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-xl font-bold leading-snug">{t('map.unavailable.title')}</h1>
        <p className="mt-2 text-sm leading-relaxed text-[var(--evergreen-80)]">{t('map.unavailable.body')}</p>

        <p className="mt-6 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--evergreen-60)]">{t('map.unavailable.stepsTitle')}</p>
        <ol className="mt-3 space-y-3">
          {steps.map((step, index) => (
            <li key={step} className="flex gap-3 text-sm leading-snug">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--trail-orange)] text-xs font-bold text-white">{index + 1}</span>
              <span className="pt-0.5">{step}</span>
            </li>
          ))}
        </ol>

        <div className="mt-7 flex flex-col gap-2 sm:flex-row">
          <button type="button" onClick={() => window.location.reload()} className="tr-btn tr-btn-primary inline-flex flex-1 items-center justify-center gap-2">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            {t('map.unavailable.retry')}
          </button>
          <a href={WEBGL2_CHECK_URL} target="_blank" rel="noreferrer" className="tr-btn tr-btn-outline inline-flex flex-1 items-center justify-center gap-2">
            {t('map.unavailable.check')}
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
          </a>
        </div>
      </div>
    </div>
  );
}
