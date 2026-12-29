import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MobileBetaButton } from './MobileBetaButton';

vi.mock('@/i18n/useI18n', () => ({
  useI18n: () => ({
    language: 'en',
    t: (key: string) => key,
  }),
}));

vi.mock('@/utils/analytics', () => ({
  trackEvent: vi.fn(),
  captureLeadAttribution: () => null,
}));

describe('MobileBetaButton', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('opens the beta modal and submits a Google Play (Android) signup', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({
        ok: true,
        status: 'waitlisted',
        platform: 'android',
        iosInviteStatus: null,
        androidStatus: 'waitlisted',
        slotsRemaining: 50,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );

    render(<MobileBetaButton />);
    fireEvent.click(screen.getByRole('button'));

    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'mobileBeta.platformAndroid' }));
    fireEvent.change(screen.getByLabelText('mobileBeta.emailLabelGoogle'), {
      target: { value: 'android.user@gmail.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'mobileBeta.submit' }));

    await waitFor(() => {
      expect(screen.getByText('mobileBeta.successTitleWaitlisted')).toBeTruthy();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/beta-signup',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('lets users open Website v2 and submit comparison rating + detailed feedback', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, id: 'fb_123', v2Preference: 'much_more' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    render(<MobileBetaButton />);
    fireEvent.click(screen.getByRole('button'));
    fireEvent.click(screen.getByRole('tab', { name: 'mobileBeta.tabV2' }));

    const v2Link = screen.getByRole('link', { name: 'mobileBeta.v2OpenButton' });
    expect(v2Link.getAttribute('href')).toBe('https://beta.trailreplay.com');

    fireEvent.click(screen.getByRole('button', { name: 'mobileBeta.v2MuchMore' }));
    fireEvent.change(screen.getByLabelText('mobileBeta.v2FeedbackLabel'), {
      target: { value: 'v2 is super fast and looks awesome, please add GPX batch upload too!' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'mobileBeta.v2Submit' }));

    await waitFor(() => {
      expect(screen.getByText('mobileBeta.v2SuccessTitle')).toBeTruthy();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/beta-feedback',
      expect.objectContaining({ method: 'POST' }),
    );
  });
});
