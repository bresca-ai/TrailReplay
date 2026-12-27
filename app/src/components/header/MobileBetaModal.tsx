import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Loader2, Smartphone, X } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
import { captureLeadAttribution, trackEvent } from '@/utils/analytics';

type PlatformOption = 'ios' | 'android' | 'both';
type WatchOption = '' | 'garmin' | 'suunto' | 'apple_watch' | 'coros' | 'other';

interface BetaSignupResponse {
  ok: boolean;
  status: 'invited' | 'waitlisted';
  platform: PlatformOption;
  iosInviteStatus: string | null;
  androidStatus: string | null;
  slotsRemaining: number | null;
  error?: string;
  message?: string;
}

export function MobileBetaModal({ onClose }: { onClose: () => void }) {
  const { t, language } = useI18n();
  const [email, setEmail] = useState('');
  const [platform, setPlatform] = useState<PlatformOption>('ios');
  const [watchBrand, setWatchBrand] = useState<WatchOption>('');
  const [website, setWebsite] = useState(''); // honeypot
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BetaSignupResponse | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);

    try {
      const response = await fetch('/api/beta-signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          platform,
          watchBrand: watchBrand || undefined,
          locale: language,
          attribution: captureLeadAttribution(),
          website,
        }),
      });
      const data = (await response.json().catch(() => null)) as BetaSignupResponse | null;
      if (!response.ok || !data?.ok) {
        const message = data?.error === 'invalid_email'
          ? t('mobileBeta.errorInvalidEmail')
          : data?.error === 'disposable_email'
            ? t('mobileBeta.errorDisposableEmail')
            : data?.error === 'rate_limited'
              ? t('mobileBeta.errorRateLimited')
              : (data?.message || t('mobileBeta.errorGeneric'));
        setError(message);
        return;
      }
      trackEvent('mobile_beta_submitted', {
        platform,
        status: data.status,
        watch_brand: watchBrand || 'none',
      });
      setResult(data);
    } catch {
      setError(t('mobileBeta.errorGeneric'));
    } finally {
      setSubmitting(false);
    }
  };

  const successBody = result
    ? result.status === 'invited'
      ? (result.platform === 'both' ? t('mobileBeta.successInvitedBoth') : t('mobileBeta.successInvitedIos'))
      : result.platform === 'android'
        ? t('mobileBeta.successWaitlistedAndroid')
        : t('mobileBeta.successWaitlisted')
    : '';

  const content = (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mobile-beta-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-md rounded-2xl border border-black/10 bg-[var(--canvas)] p-6 text-[var(--evergreen)] shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label={t('mobileBeta.close')}
          className="absolute right-4 top-4 rounded-lg p-1.5 text-[var(--evergreen)]/60 transition-colors hover:bg-black/5 hover:text-[var(--evergreen)]"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="mb-4 flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--evergreen)] text-[var(--canvas)]">
            <Smartphone className="h-5 w-5" />
          </div>
          <div>
            <h2 id="mobile-beta-title" className="text-lg font-bold leading-tight">
              {t('mobileBeta.title')}
            </h2>
            <p className="text-xs text-[var(--evergreen)]/70">
              {t('mobileBeta.subtitle')}
            </p>
          </div>
        </div>

        {result ? (
          <div className="space-y-4 py-2">
            <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-emerald-900">
                  {result.status === 'invited' ? t('mobileBeta.successTitleInvited') : t('mobileBeta.successTitleWaitlisted')}
                </p>
                <p className="text-xs leading-relaxed text-emerald-900/80">
                  {successBody}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-xl bg-[var(--evergreen)] px-4 py-2.5 text-sm font-semibold text-[var(--canvas)] transition-opacity hover:opacity-90"
            >
              {t('mobileBeta.done')}
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <p className="text-xs leading-relaxed text-[var(--evergreen)]/80">
              {t('mobileBeta.description')}
            </p>

            {/* Honeypot anti-spam field */}
            <input
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(event) => setWebsite(event.target.value)}
              className="hidden"
              aria-hidden="true"
            />

            <div className="space-y-1.5">
              <label htmlFor="beta-email-input" className="block text-xs font-semibold">
                {t('mobileBeta.emailLabel')}
              </label>
              <input
                id="beta-email-input"
                type="email"
                required
                autoFocus
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder={t('mobileBeta.emailPlaceholder')}
                className="w-full rounded-xl border border-black/15 bg-white px-3.5 py-2.5 text-sm text-[var(--evergreen)] outline-none transition-colors focus:border-[var(--trail-orange)]"
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-semibold">
                {t('mobileBeta.platformLabel')}
              </span>
              <div className="grid grid-cols-3 gap-2">
                {([
                  { id: 'ios', label: t('mobileBeta.platformIos') },
                  { id: 'android', label: t('mobileBeta.platformAndroid') },
                  { id: 'both', label: t('mobileBeta.platformBoth') },
                ] as const).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setPlatform(option.id)}
                    aria-pressed={platform === option.id}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                      platform === option.id
                        ? 'border-[var(--evergreen)] bg-[var(--evergreen)] text-[var(--canvas)]'
                        : 'border-black/15 bg-white text-[var(--evergreen)] hover:bg-black/5'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="beta-watch-select" className="block text-xs font-semibold">
                {t('mobileBeta.watchLabel')}
              </label>
              <select
                id="beta-watch-select"
                value={watchBrand}
                onChange={(event) => setWatchBrand(event.target.value as WatchOption)}
                className="w-full rounded-xl border border-black/15 bg-white px-3.5 py-2.5 text-sm text-[var(--evergreen)] outline-none transition-colors focus:border-[var(--trail-orange)]"
              >
                <option value="">{t('mobileBeta.watchOptional')}</option>
                <option value="garmin">Garmin</option>
                <option value="suunto">Suunto</option>
                <option value="apple_watch">Apple Watch</option>
                <option value="coros">Coros</option>
                <option value="other">{t('mobileBeta.watchOther')}</option>
              </select>
            </div>

            {error ? (
              <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-700">
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--trail-orange)] px-4 py-2.5 text-sm font-semibold text-[var(--canvas)] transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {submitting ? t('mobileBeta.submitting') : t('mobileBeta.submit')}
            </button>

            <p className="text-center text-[11px] text-[var(--evergreen)]/60">
              {t('mobileBeta.privacyNote')}
            </p>
          </form>
        )}
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
}
