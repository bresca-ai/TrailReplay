import { afterEach, expect, it } from 'vitest';
import { failedMediaAsset } from './mediaPanelLoader';

const media = location.origin + '/assets/PicturesPanel-a0_b-1d3.js';
const failure = (url: string) => new TypeError('Failed to fetch dynamically imported module: ' + url);

function preload(href: string) {
  const link = document.createElement('link');
  link.rel = 'modulepreload';
  link.href = href;
  link.dataset.testMedia = 'true';
  document.head.append(link);
}

afterEach(() => document.querySelectorAll('link[data-test-media]').forEach(link => link.remove()));

it('matches only the failed media entry for the current page', () => {
  expect(failedMediaAsset(failure(media))).toBeUndefined();
  preload(media);
  preload(location.origin + '/assets/TracksPanel-abc.js');
  expect(failedMediaAsset(failure(media))).toBe(media);
  expect(failedMediaAsset(failure(media.replace('a0_b', 'other')))).toBeUndefined();
  expect(failedMediaAsset(failure('/assets/TracksPanel-abc.js'))).toBeUndefined();
  expect(failedMediaAsset(new Error(media))).toBeUndefined();
  preload(media.replace('a0_b', 'other'));
  expect(failedMediaAsset(failure(media))).toBeUndefined();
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
  expect(failedMediaAsset(failure(href))).toBeUndefined();
});
