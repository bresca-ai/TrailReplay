import { renderToString } from 'react-dom/server';
import { releaseCopy } from '@/releases/releaseCopy';
import { ReleasePage } from '@/releases/ReleasePage';
import { GpxDownloadGuidePage } from '@/help/GpxDownloadGuidePage';
import { TutorialPage } from '@/help/TutorialPage';
import { AgentsPage } from '@/help/AgentsPage';
import { HomeStaticContent } from '@/prerender/HomeStaticContent';
import { SeoLandingPage } from '@/seo/SeoLandingPage';
import { SEO_LANDING_PAGES, type SeoLandingSlug } from '@/seo/seoPages';
import { SEO_LANDING_PAGES_DE } from '@/seo/seoPages.de';
import { landingLanguages, translateSeoCopy } from '@/seo/seoTranslations';
import { LANGUAGE_CODES } from '@/i18n/languages';
import { translate } from '@/i18n/translations';
import { PrerenderLanguageContext } from '@/i18n/useI18n';
import { HOME_TRANSLATIONS } from '@/prerender/homeTranslations';

/**
 * Build-time prerendering of every crawlable document.
 *
 * The client entries mount into `#root` and replace whatever is already there,
 * so this markup only ever reaches crawlers and first paint — it never has to
 * stay in sync with runtime state.
 */
const seoSlugs = Object.keys(SEO_LANDING_PAGES) as SeoLandingSlug[];

const pages: Record<string, () => string> = {
  'index.html': () => renderToString(<HomeStaticContent />),
  'releases.html': () => renderToString(<ReleasePage />),
  'tutorial.html': () => renderToString(<TutorialPage />),
  'agents.html': () => renderToString(<AgentsPage />),
  'gpx-download-guide.html': () => renderToString(<GpxDownloadGuidePage />),
  ...Object.fromEntries(
    seoSlugs.map((slug) => [
      `${slug}.html`,
      () => renderToString(<SeoLandingPage page={SEO_LANDING_PAGES[slug]} />),
    ]),
  ),
};

export function renderAllPages(): Record<string, string> {
  const result = Object.fromEntries(Object.entries(pages).map(([file, render]) => [file, render()]));
  const helpComponents = { releases: ReleasePage, tutorial: TutorialPage, 'gpx-download-guide': GpxDownloadGuidePage, agents: AgentsPage };
  for (const language of LANGUAGE_CODES.filter((code) => code !== 'en')) {
    result[`${language.toLowerCase()}/index.html`] = renderToString(<HomeStaticContent language={language} />);
    for (const [slug, Component] of Object.entries(helpComponents)) {
      result[`${language.toLowerCase()}/${slug}.html`] = renderToString(
        <PrerenderLanguageContext.Provider value={language}><Component /></PrerenderLanguageContext.Provider>,
      );
    }
  }
  for (const slug of seoSlugs) {
    for (const language of landingLanguages(slug).filter((code) => code !== 'en')) {
      result[`${language.toLowerCase()}/${slug}.html`] = renderToString(
        <PrerenderLanguageContext.Provider value={language}><SeoLandingPage page={SEO_LANDING_PAGES[slug]} /></PrerenderLanguageContext.Provider>,
      );
    }
  }
  return result;
}

const CONCISE_AGENTS_TITLES: Record<Exclude<(typeof LANGUAGE_CODES)[number], 'en'>, string> = {
  es: 'Agentes de IA para vídeos de rutas GPX',
  ca: 'Agents d’IA per a vídeos de rutes GPX',
  de: 'KI-Agenten für 3D-GPX-Routenvideos',
  fr: 'Agents IA pour vidéos de parcours GPX',
  'pt-BR': 'Agentes de IA para vídeos de rotas GPX',
  'zh-TW': '用 AI 代理自動製作 3D GPX 路線影片',
};

export function localizedHelpMetadata(language: (typeof LANGUAGE_CODES)[number], slug: string) {
  if (slug === 'releases') return { title: releaseCopy[language].title, description: releaseCopy[language].metadata };
  const key = slug === 'gpx-download-guide' ? 'gpxGuide' : slug;
  const title = slug === 'agents' && language !== 'en'
    ? CONCISE_AGENTS_TITLES[language]
    : translate(language, `help.${key}.title`);
  return {
    title,
    description: translate(language, `help.${key}.description`),
  };
}

export function localizedLandingMetadata(language: (typeof LANGUAGE_CODES)[number], slug: SeoLandingSlug) {
  const page = language === 'de' ? SEO_LANDING_PAGES_DE[slug] : translateSeoCopy(SEO_LANDING_PAGES[slug], language);
  return { title: page.title, description: page.description, faq: page.faq };
}

export function localizedHomeMetadata(language: Exclude<(typeof LANGUAGE_CODES)[number], 'en'>) {
  return HOME_TRANSLATIONS[language];
}

export function localizedStructuredData(language: Exclude<(typeof LANGUAGE_CODES)[number], 'en'>, slug: string) {
  const prefix = `/${language.toLowerCase()}`;
  const homeUrl = `https://trailreplay.com${prefix}/`;

  if (slug === 'index') {
    const metadata = HOME_TRANSLATIONS[language];
    return {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'TrailReplay',
      url: homeUrl,
      inLanguage: language,
      description: metadata.description,
      applicationCategory: 'MultimediaApplication',
      operatingSystem: 'Web Browser',
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
    };
  }

  const pageUrl = `https://trailreplay.com${prefix}/${slug}`;

  if (seoSlugs.includes(slug as SeoLandingSlug)) {
    const metadata = localizedLandingMetadata(language, slug as SeoLandingSlug);
    const graph: Record<string, unknown>[] = [
      {
        '@type': 'SoftwareApplication',
        name: `TrailReplay — ${metadata.title}`,
        url: pageUrl,
        inLanguage: language,
        description: metadata.description,
        applicationCategory: 'MultimediaApplication',
        operatingSystem: 'Web Browser',
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'TrailReplay', item: homeUrl },
          { '@type': 'ListItem', position: 2, name: metadata.title, item: pageUrl },
        ],
      },
    ];
    if (metadata.faq?.length) {
      graph.push({
        '@type': 'FAQPage',
        inLanguage: language,
        mainEntity: metadata.faq.map((item) => ({
          '@type': 'Question',
          name: item.question,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.answer,
          },
        })),
      });
    }
    return { '@context': 'https://schema.org', '@graph': graph };
  }

  const metadata = localizedHelpMetadata(language, slug);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        name: metadata.title,
        url: pageUrl,
        inLanguage: language,
        description: metadata.description,
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'TrailReplay', item: homeUrl },
          { '@type': 'ListItem', position: 2, name: metadata.title, item: pageUrl },
        ],
      },
    ],
  };
}
