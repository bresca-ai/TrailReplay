import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HomeOverviewContent, HomeStaticContent } from './HomeStaticContent';

describe('HomeOverviewContent', () => {
  it('renders the primary H1 and all core SEO and help links in English', () => {
    render(<HomeOverviewContent language="en" as="footer" />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/GPX to Video Converter/i);
    for (const href of [
      '/releases',
      '/tutorial',
      '/gpx-download-guide',
      '/agents',
      '/gpx-animation',
      '/strava-to-video',
      '/garmin-to-video',
      '/cycling-route-animation',
      '/running-route-animation',
      '/cinematic-camera',
      '/relive-alternative',
    ]) {
      expect(document.querySelector(`a[href="${href}"]`)).not.toBeNull();
    }
  });

  it('localizes German links including /de/relive-alternative and /de/agents', () => {
    render(<HomeStaticContent language="de" />);
    expect(document.querySelector('a[href="/de/relive-alternative"]')).not.toBeNull();
    expect(document.querySelector('a[href="/de/agents"]')).not.toBeNull();
    expect(document.querySelector('a[href="/de/gpx-animation"]')).not.toBeNull();
  });
});
