import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { UTMB_SHOWCASE_EMBED_URL, UTMB_SHOWCASE_YOUTUBE_URL, UtmbShowcaseCard } from './UtmbShowcaseCard';

afterEach(() => {
  cleanup();
});

describe('UtmbShowcaseCard', () => {
  it('renders a lightweight poster facade and swaps to the nocookie YouTube embed on click', () => {
    render(<UtmbShowcaseCard variant="hero" location="tutorial" />);

    expect(document.querySelector('iframe')).toBeNull();
    expect(screen.getByRole('link', { name: /watch on youtube in 1440p/i })).toHaveAttribute(
      'href',
      UTMB_SHOWCASE_YOUTUBE_URL,
    );

    fireEvent.click(screen.getByRole('button', { name: /play the utmb mont-blanc/i }));

    const iframe = document.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe).toHaveAttribute('src', UTMB_SHOWCASE_EMBED_URL);
  });

  it('renders the compact variant for the info panel', () => {
    render(<UtmbShowcaseCard variant="compact" location="info_panel" />);

    expect(screen.getByText(/utmb mont-blanc, 171 km in 3d/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /youtube/i })).toHaveAttribute(
      'href',
      UTMB_SHOWCASE_YOUTUBE_URL,
    );
  });
});
