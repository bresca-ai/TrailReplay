import { HOME_TRANSLATIONS } from './homeTranslations';
import type { LanguageCode } from '@/i18n/languages';
import { localizedSitePath } from '@/seo/seoLocale';

const HELP_LINKS = [
  { href: '/releases', label: 'What’s new in TrailReplay', body: 'Explore release notes, new features and fixes.' },
  { href: '/tutorial', label: 'TrailReplay tutorial & workflow', body: 'The full TrailReplay workflow, from import to a finished export.' },
  { href: '/gpx-download-guide', label: 'How to import a route', body: 'Use one bookmark for Strava and Wikiloc, or follow the manual GPX steps for other platforms.' },
  { href: '/agents', label: 'AI agents & .replay automation', body: 'Build TrailReplay projects programmatically from a folder of GPX tracks and photos.' },
];

const LANDING_LINKS = [
  { slug: 'cinematic-camera', title: 'Direct the camera in your own route video', description: 'Turn a GPX file into a directed 3D flyover with saved camera shots and smooth transitions.' },
  { slug: 'strava-to-video', title: 'Turn a Strava activity into a 3D route video', description: 'Export your GPX from Strava and create an animated map replay with live stats, photos, and elevation.' },
  { slug: 'garmin-to-video', title: 'Turn a Garmin activity into a 3D route video', description: 'Export a GPX or FIT file from Garmin Connect and animate it over 3D terrain in your browser.' },
  { slug: 'gpx-animation', title: 'GPX Animator: Animate a GPX File on a 3D Map', description: 'Free browser-based GPX animator with 3D terrain, live elevation profile, stats, and MP4/WebM video export.' },
  { slug: 'cycling-route-animation', title: 'Create an animated cycling route video', description: 'Turn GPX bike rides and bikepacking trips into 3D terrain videos with elevation, speed, and photos.' },
  { slug: 'running-route-animation', title: 'Create an animated running route video', description: 'Turn marathon, trail run, or ultra GPX tracks into 3D route animations with pace and elevation.' },
  { slug: 'relive-alternative', title: 'A free, open-source Relive alternative in your browser', description: 'Create 3D route videos from GPX, KML, or FIT files with no account, no subscription, and no cloud uploads.' },
] as const;

const LOCALIZED_RELEASE_TITLES: Record<Exclude<LanguageCode, 'en'>, string> = {
  es: 'Novedades',
  ca: 'Novetats',
  de: 'Neuigkeiten',
  fr: 'Nouveautés',
  'zh-TW': '最新消息',
};

const LOCALIZED_AGENTS_TITLES: Record<Exclude<LanguageCode, 'en'>, string> = {
  es: 'Agentes de IA y archivos .replay',
  ca: 'Agents d’IA i fitxers .replay',
  de: 'KI-Agenten & .replay-Dateien',
  fr: 'Agents IA et fichiers .replay',
  'zh-TW': 'AI 代理與 .replay 專案檔',
};

/**
 * Crawlable, visible overview and internal link graph for the studio homepage.
 *
 * Rendered both during static prerendering (`HomeStaticContent`) and below the
 * full-viewport studio in `App.tsx` so Googlebot's post-JS DOM preserves the
 * exact same heading, copy, and internal links as the initial HTML.
 */
export function HomeOverviewContent({
  language = 'en',
  as = 'main',
}: {
  language?: LanguageCode;
  as?: 'main' | 'footer';
}) {
  const Container = as;
  const containerClass = as === 'footer'
    ? 'border-t border-[var(--evergreen)]/15 bg-[var(--canvas)] text-[var(--evergreen)]'
    : 'text-[var(--evergreen)]';

  if (language !== 'en') {
    const copy = HOME_TRANSLATIONS[language];
    return (
      <Container className={containerClass} aria-label="TrailReplay overview">
        <div className="mx-auto max-w-4xl px-6 py-14">
          <h1 className="text-2xl font-bold tracking-[-0.03em] sm:text-3xl">{copy.title}</h1>
          <p className="mt-4 leading-7">{copy.description}</p>
          <p className="mt-3 leading-7 opacity-85">{copy.privacy}</p>

          <h2 className="mt-10 text-xl font-bold">{copy.how}</h2>
          <ol className="mt-4 list-decimal space-y-2 pl-5 leading-7">
            {copy.steps.map((step) => <li key={step}>{step}</li>)}
          </ol>

          <div className="mt-10 grid gap-8 sm:grid-cols-2">
            <nav aria-label={copy.guides}>
              <h2 className="text-xl font-bold">{copy.guides}</h2>
              <ul className="mt-4 space-y-2.5 leading-7">
                <li><a href={localizedSitePath('/releases', language)} className="font-semibold underline">{LOCALIZED_RELEASE_TITLES[language]}</a></li>
                <li><a href={localizedSitePath('/tutorial', language)} className="font-semibold underline">{copy.tutorial}</a></li>
                <li><a href={localizedSitePath('/gpx-download-guide', language)} className="font-semibold underline">{copy.guide}</a></li>
                <li><a href={localizedSitePath('/agents', language)} className="font-semibold underline">{LOCALIZED_AGENTS_TITLES[language]}</a></li>
              </ul>
            </nav>

            <nav aria-label={copy.landing}>
              <h2 className="text-xl font-bold">{copy.landing}</h2>
              <ul className="mt-4 space-y-2.5 leading-7">
                {LANDING_LINKS.map((page, index) => (
                  <li key={page.slug}>
                    <a href={localizedSitePath(`/${page.slug}`, language)} className="font-semibold underline">
                      {copy.pageTitles[index] ?? page.title}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </div>

          <p className="mt-10 border-t border-[var(--evergreen)]/10 pt-6 text-sm opacity-80">
            <a href="/acknowledgments" className="underline">Acknowledgments</a>
            {' · '}
            <a href="/privacy" className="underline">Privacy</a>
            {' · '}
            <a href="/terms" className="underline">Terms</a>
            {' · '}
            <a href="https://github.com/bresca-ai/TrailReplay" className="underline">Source on GitHub</a>
          </p>
        </div>
      </Container>
    );
  }

  return (
    <Container className={containerClass} aria-label="TrailReplay overview">
      <div className="mx-auto max-w-4xl px-6 py-14">
        <h1 className="text-2xl font-bold tracking-[-0.04em] sm:text-3xl">
          GPX to Video Converter — Turn a GPX File Into a 3D Route Video
        </h1>
        <p className="mt-4 leading-7">
          TrailReplay is a free, open-source GPX to video converter for runners, cyclists, hikers, and
          outdoor creators. Import a GPX, KML, or FIT track, replay it on a 3D map with terrain, and
          export the animation as an MP4 or WebM video with distance, pace, elevation, photos, and
          annotations.
        </p>
        <p className="mt-3 leading-7 opacity-85">
          Routes are parsed locally in your browser — no account, no upload, and no installation.
        </p>

        <h2 className="mt-10 text-xl font-bold">How it works</h2>
        <ol className="mt-4 space-y-2 leading-7">
          <li>1. Import one or more GPX, KML, or FIT files, or combine them into a longer journey.</li>
          <li>2. Choose the basemap, 3D terrain, camera behaviour, and trail style.</li>
          <li>3. Add live statistics, elevation, photos, icons, and text annotations.</li>
          <li>4. Record an MP4 or WebM in landscape, square, or vertical format.</li>
        </ol>

        <div className="mt-10 grid gap-8 sm:grid-cols-2">
          <nav aria-label="Guides">
            <h2 className="text-xl font-bold">Guides</h2>
            <ul className="mt-4 space-y-3 leading-7">
              {HELP_LINKS.map(({ href, label, body }) => (
                <li key={href}>
                  <a href={href} className="font-semibold underline">{label}</a>
                  <span className="block text-sm opacity-80">{body}</span>
                </li>
              ))}
            </ul>
          </nav>

          <nav aria-label="Make a route video">
            <h2 className="text-xl font-bold">Make a route video</h2>
            <ul className="mt-4 space-y-3 leading-7">
              {LANDING_LINKS.map((page) => (
                <li key={page.slug}>
                  <a href={`/${page.slug}`} className="font-semibold underline">{page.title}</a>
                  <span className="block text-sm opacity-80">{page.description}</span>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <p className="mt-10 border-t border-[var(--evergreen)]/10 pt-6 text-sm opacity-80">
          <a href="/acknowledgments" className="underline">Acknowledgments</a>
          {' · '}
          <a href="/privacy" className="underline">Privacy</a>
          {' · '}
          <a href="/terms" className="underline">Terms</a>
          {' · '}
          <a href="https://github.com/bresca-ai/TrailReplay" className="underline">Source on GitHub</a>
        </p>
      </div>
    </Container>
  );
}

export function HomeStaticContent({ language = 'en' }: { language?: LanguageCode }) {
  return (
    <div className="h-[100svh] overflow-hidden">
      <HomeOverviewContent language={language} as="main" />
    </div>
  );
}
