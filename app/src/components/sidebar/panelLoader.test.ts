import { afterEach, expect, it } from 'vitest';
import { failedPanelAsset } from './panelLoader';

const media = location.origin + '/assets/PicturesPanel-a0_b-1d3.js';
const failure = (url: string) => new TypeError('Failed to fetch dynamically imported module: ' + url);

function preload(href: string) {
  const link = document.createElement('link');
  link.rel = 'modulepreload';
  link.href = href;
  link.dataset.testPanel = 'true';
  document.head.append(link);
}

afterEach(() => document.querySelectorAll('link[data-test-panel]').forEach(link => link.remove()));

it('matches only the failed media entry for the current page', () => {
  expect(failedPanelAsset('PicturesPanel', failure(media))).toBeUndefined();
  preload(media);
  preload(location.origin + '/assets/TracksPanel-abc.js');
  expect(failedPanelAsset('PicturesPanel', failure(media))).toBe(media);
  expect(failedPanelAsset('PicturesPanel', failure(media.replace('a0_b', 'other')))).toBeUndefined();
  expect(failedPanelAsset('PicturesPanel', failure('/assets/TracksPanel-abc.js'))).toBeUndefined();
  expect(failedPanelAsset('PicturesPanel', new Error(media))).toBeUndefined();
  preload(media.replace('a0_b', 'other'));
  expect(failedPanelAsset('PicturesPanel', failure(media))).toBeUndefined();
});

it.each([
  media + '?new',
  media + '#other',
  media.replace('://', '://user@'),
  'https://other.invalid/assets/PicturesPanel-abc.js',
  location.origin + '/other/PicturesPanel-abc.js',
  location.origin + '/assets/PicturesPanel-abc.js/other.js',
  location.origin + '/assets/JourneyPanel-abc.js',
])('ignores a noncanonical preload %s', href => {
  preload(href);
  expect(failedPanelAsset('PicturesPanel', failure(href))).toBeUndefined();
});

it.each(['TracksPanel', 'JourneyPanel', 'AnnotationsPanel', 'SettingsPanel', 'ExportPanel'] as const)(
  'only accepts the current %s entry even when another panel is preloaded',
  name => {
    const url = location.origin + '/assets/' + name + '-a3_b7-x.js';
    preload(media);
    preload(url);
    expect(failedPanelAsset(name, failure(url))).toBe(url);
    expect(failedPanelAsset(name, failure(media))).toBeUndefined();
    expect(failedPanelAsset('PicturesPanel', failure(url))).toBeUndefined();
    preload(url.replace('a3_b7-x', 'old'));
    expect(failedPanelAsset(name, failure(url))).toBeUndefined();
  },
);
