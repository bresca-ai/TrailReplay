import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    vi.restoreAllMocks();
  });

  it('opens the beta modal and submits an iOS TestFlight signup', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({
        ok: true,
        status: 'invited',
        platform: 'ios',
        iosInviteStatus: 'invited',
        androidStatus: null,
        slotsRemaining: 49,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );

    render(<MobileBetaButton />);
    fireEvent.click(screen.getByRole('button'));

    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('mobileBeta.emailLabel'), {
      target: { value: 'runner@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'mobileBeta.submit' }));

    await waitFor(() => {
      expect(screen.getByText('mobileBeta.successTitleInvited')).toBeTruthy();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/beta-signup',
      expect.objectContaining({ method: 'POST' }),
    );
  });
});
