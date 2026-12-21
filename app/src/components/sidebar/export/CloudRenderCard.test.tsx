import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudRenderCard } from './CloudRenderCard';

const mockBuildReplayArchive = vi.fn();
const mockAppState: { tracks: unknown[]; playback?: { totalDuration?: number } } = { tracks: [] };

vi.mock('@/store/useAppStore', () => {
  const useAppStore = (selector?: (state: typeof mockAppState) => unknown) =>
    selector ? selector(mockAppState) : mockAppState;
  useAppStore.getState = () => mockAppState;
  return { useAppStore };
});

vi.mock('@/utils/projectFile/buildReplayArchive', () => ({
  buildReplayArchive: (...args: unknown[]) => mockBuildReplayArchive(...args),
}));

const t = (key: string) => key;

function expandAndFill(email = 'runner@example.com', password = 'secret') {
  fireEvent.change(screen.getByLabelText('export.cloudRenderEmail'), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('export.cloudRenderPassword'), { target: { value: password } });
}

beforeEach(() => {
  vi.useFakeTimers();
  mockBuildReplayArchive.mockResolvedValue(new Blob(['archive-bytes'], { type: 'application/zip' }));
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  mockBuildReplayArchive.mockReset();
});

describe('CloudRenderCard', () => {
  it('renders expanded by default and collapses on click', () => {
    render(<CloudRenderCard disabled={false} t={t} />);

    const toggle = screen.getByRole('button', { name: /export\.cloudRenderTitle/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('export.cloudRenderHint')).toBeInTheDocument();
    expect(screen.getByLabelText('export.cloudRenderEmail')).toBeInTheDocument();
    expect(screen.getByLabelText('export.cloudRenderPassword')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'export.cloudRenderStart' })).toBeDisabled();

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('export.cloudRenderEmail')).not.toBeInTheDocument();
  });

  it('disables submit when disabled prop is true even if fields are filled', () => {
    render(<CloudRenderCard disabled={true} t={t} />);
    expandAndFill();
    expect(screen.getByRole('button', { name: 'export.cloudRenderStart' })).toBeDisabled();
  });

  it('shows invalid password error on 401 response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<CloudRenderCard disabled={false} t={t} />);
    expandAndFill('runner@example.com', 'wrong-pass');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'export.cloudRenderStart' }));
    });

    expect(mockBuildReplayArchive).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/render-jobs'),
      expect.objectContaining({ method: 'POST', body: expect.any(FormData) }),
    );
    const formData = fetchMock.mock.calls[0][1].body as FormData;
    expect(formData.get('email')).toBe('runner@example.com');
    expect(formData.get('password')).toBe('wrong-pass');
    expect(formData.get('client')).toBe('web');
    expect(formData.get('archive')).toBeInstanceOf(Blob);

    expect(screen.getByRole('alert')).toHaveTextContent('export.cloudRenderInvalidPassword');
  });

  it('shows server error message on non-401 error response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Queue full' }), { status: 503 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<CloudRenderCard disabled={false} t={t} />);
    expandAndFill();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'export.cloudRenderStart' }));
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Queue full');
  });

  it('polls every 3000ms through queued, rendering, and completed states', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ jobId: 'job-123' }), { status: 202 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'rendering', progress: 45 }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'completed',
            progress: 100,
            downloadUrl: 'https://cdn.example.com/video.mp4',
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(<CloudRenderCard disabled={false} t={t} />);
    expandAndFill();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'export.cloudRenderStart' }));
    });

    expect(screen.getByRole('status')).toHaveTextContent('export.cloudRenderQueued');
    expect(screen.getByRole('dialog')).toHaveTextContent('export.cloudRenderSavePromptTitle');
    expect(screen.getByRole('button', { name: 'export.cloudRenderStart' })).toBeDisabled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/render-jobs/job-123'));
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '45');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    const link = screen.getByRole('link', { name: 'export.download' });
    expect(link).toHaveAttribute('href', 'https://cdn.example.com/video.mp4');
    expect(link).toHaveAttribute('download');
  });

  it('shows error and stops polling when job fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ jobId: 'job-fail' }), { status: 202 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'failed', error: 'FFmpeg crashed' }), { status: 200 }),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(<CloudRenderCard disabled={false} t={t} />);
    expandAndFill();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'export.cloudRenderStart' }));
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(screen.getByRole('alert')).toHaveTextContent('FFmpeg crashed');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('cleans up polling timer on unmount', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ jobId: 'job-unmount' }), { status: 202 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { unmount } = render(<CloudRenderCard disabled={false} t={t} />);
    expandAndFill();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'export.cloudRenderStart' }));
    });

    unmount();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('restores a pending cloud render job after page reload', async () => {
    window.localStorage.setItem(
      'trailreplay-active-cloud-render-v1',
      JSON.stringify({ jobId: 'job-restored', email: 'runner@example.com', createdAt: Date.now() }),
    );
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ status: 'rendering', progress: 68, estimatedRemainingSeconds: 90 }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<CloudRenderCard disabled={false} t={t} />);

    expect(screen.getByRole('status')).toHaveTextContent('export.cloudRenderQueued');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/render-jobs/job-restored'));
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '68');
  });
});
