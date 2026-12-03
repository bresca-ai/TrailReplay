import { releaseCopy } from '@/releases/releaseCopy';
import { HOME_TRANSLATIONS } from './homeTranslations';
import type { LanguageCode } from '@/i18n/languages';
import { seoLocalizedPath } from '@/seo/seoLocale';
import { landingLanguage } from '@/seo/seoTranslations';
import { SEO_LANDING_PAGES, type SeoLandingSlug } from '@/seo/seoPages';

const HELP_LINKS = [
  { href: '/releases', label: 'What’s new in TrailReplay', body: 'Explore release notes, new features and fixes.' },
  { href: '/tutorial', label: 'TrailReplay tutorial & workflow', body: 'The full TrailReplay workflow, from import to a finished export.' },
  { href: '/gpx-download-guide', label: 'How to import a route', body: 'Use one bookmark for Strava and Wikiloc, or follow the manual GPX steps for other platforms.' },
];

/**
 * Crawlable first-paint content for the studio homepage.
 *
 * `main.tsx` mounts the real application into the same `#root` node, so this is
 * replaced as soon as the bundle executes. It exists so that crawlers (and the
 * first frame) get a described page and a link graph instead of an empty div.
 */
export function HomeStaticContent({ language = 'en' }: { language?: LanguageCode }) {
  if (language !== 'en') {
    const copy = HOME_TRANSLATIONS[language];
    return <div className="h-[100svh] overflow-hidden"><main className="mx-auto max-w-3xl px-6 py-16 text-[var(--evergreen)]">
      <h1 className="text-3xl font-bold">{copy.title}</h1>
      <p className="mt-4 leading-7">{copy.description}</p><p className="mt-4 leading-7">{copy.privacy}</p>
      <h2 className="mt-10 text-xl font-bold">{copy.how}</h2><ol>{copy.steps.map((step) => <li key={step}>{step}</li>)}</ol>
      <h2 className="mt-10 text-xl font-bold">{copy.guides}</h2><ul>
        <li><a href={seoLocalizedPath('/releases', language)}>{releaseCopy[language].title}</a></li>
        <li><a href={seoLocalizedPath('/tutorial', language)}>{copy.tutorial}</a></li>
        <li><a href={seoLocalizedPath('/gpx-download-guide', language)}>{copy.guide}</a></li>
      </ul>
      <h2 className="mt-10 text-xl font-bold">{copy.landing}</h2><ul>
        {Object.values(SEO_LANDING_PAGES).map((page, index) => <li key={page.slug}><a href={seoLocalizedPath(`/${page.slug}`, landingLanguage(page.slug, language))}>{copy.pageTitles[index]}</a></li>)}
      </ul>
    </main></div>;
  }
  const landingPages = Object.keys(SEO_LANDING_PAGES) as SeoLandingSlug[];

  return (
    <div className="h-[100svh] overflow-hidden">
    <main className="mx-auto max-w-3xl px-6 py-16 text-[var(--evergreen)]">
      <h1 className="text-3xl font-bold tracking-[-0.04em]">
        GPX to Video Converter — Turn a GPX File Into a 3D Route Video
      </h1>
      <p className="mt-4 leading-7">
        TrailReplay is a free, open-source GPX to video converter for runners, cyclists, hikers, and
        outdoor creators. Import a GPX, KML, or FIT track, replay it on a 3D map with terrain, and
        export the animation as an MP4 or WebM video with distance, pace, elevation, photos, and
        annotations.
      </p>
      <p className="mt-4 leading-7">
        Routes are parsed locally in your browser — no account, no upload, and no installation.
      </p>

      <h2 className="mt-10 text-xl font-bold">How it works</h2>
      <ol className="mt-4 space-y-2 leading-7">
        <li>1. Import one or more GPX or KML files, or combine them into a longer journey.</li>
        <li>2. Choose the basemap, 3D terrain, camera behaviour, and trail style.</li>
        <li>3. Add live statistics, elevation, photos, icons, and text annotations.</li>
        <li>4. Record an MP4 or WebM in landscape, square, or vertical format.</li>
      </ol>

      <h2 className="mt-10 text-xl font-bold">Guides</h2>
      <ul className="mt-4 space-y-3 leading-7">
        {HELP_LINKS.map(({ href, label, body }) => (
          <li key={href}>
            <a href={href} className="font-semibold underline">{label}</a>
            <span className="block text-sm">{body}</span>
          </li>
        ))}
      </ul>

      <h2 className="mt-10 text-xl font-bold">Make a route video</h2>
      <ul className="mt-4 space-y-3 leading-7">
        {landingPages.map((slug) => {
          const page = SEO_LANDING_PAGES[slug];
          return (
            <li key={slug}>
              <a href={`/${slug}`} className="font-semibold underline">{page.title}</a>
              <span className="block text-sm">{page.description}</span>
            </li>
          );
        })}
      </ul>

      <p className="mt-10 text-sm">
        <a href="/acknowledgments" className="underline">Acknowledgments</a>
        {' · '}
        <a href="/privacy" className="underline">Privacy</a>
        {' · '}
        <a href="/terms" className="underline">Terms</a>
        {' · '}
        <a href="https://github.com/bresca-ai/TrailReplay" className="underline">Source on GitHub</a>
      </p>
    </main>
    </div>
  );
}
