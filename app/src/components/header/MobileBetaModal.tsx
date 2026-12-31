import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, ExternalLink, Globe, Loader2, MessageSquarePlus, Smartphone, X } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
import { captureLeadAttribution, trackEvent } from '@/utils/analytics';

export type BetaModalTab = 'mobile' | 'v2';

type PlatformOption = 'ios' | 'android' | 'both';
type WatchOption = '' | 'garmin' | 'suunto' | 'apple_watch' | 'coros' | 'other';
type V2Preference = 'much_more' | 'more' | 'same' | 'less';

const WEBSITE_V2_URL = 'https://beta.trailreplay.com';
const MAX_FEEDBACK_CHARS = 5000;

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

interface BetaFeedbackResponse {
  ok: boolean;
  id?: string;
  error?: string;
  message?: string;
}

export function MobileBetaModal({
  initialTab = 'mobile',
  onClose,
}: {
  initialTab?: BetaModalTab;
  onClose: () => void;
}) {
  const { t, language } = useI18n();
  const [activeTab, setActiveTab] = useState<BetaModalTab>(initialTab);

  // Mobile app beta signup state
  const [email, setEmail] = useState('');
  const [platform, setPlatform] = useState<PlatformOption>('ios');
  const [watchBrand, setWatchBrand] = useState<WatchOption>('');
  const [mobileNote, setMobileNote] = useState('');
  const [website, setWebsite] = useState(''); // honeypot
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BetaSignupResponse | null>(null);

  // Website v2 feedback state
  const [v2Preference, setV2Preference] = useState<V2Preference | null>(null);
  const [v2Feedback, setV2Feedback] = useState('');
  const [v2Email, setV2Email] = useState('');
  const [v2Submitting, setV2Submitting] = useState(false);
  const [v2Error, setV2Error] = useState<string | null>(null);
  const [v2Done, setV2Done] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleMobileSubmit = async (event: FormEvent) => {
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
          feedback: mobileNote.trim() || undefined,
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

  const handleV2FeedbackSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (v2Submitting) return;
    if (!v2Preference && !v2Feedback.trim()) {
      setV2Error(t('mobileBeta.errorEmptyFeedback'));
      return;
    }
    setV2Error(null);
    setV2Submitting(true);

    try {
      const response = await fetch('/api/beta-feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          v2Preference: v2Preference ?? undefined,
          feedback: v2Feedback.trim(),
          email: (v2Email.trim() || email.trim()) || undefined,
          locale: language,
          attribution: captureLeadAttribution(),
          website,
        }),
      });
      const data = (await response.json().catch(() => null)) as BetaFeedbackResponse | null;
      if (!response.ok || !data?.ok) {
        const message = data?.error === 'invalid_email'
          ? t('mobileBeta.errorInvalidEmail')
          : data?.error === 'disposable_email'
            ? t('mobileBeta.errorDisposableEmail')
            : data?.error === 'rate_limited'
              ? t('mobileBeta.errorRateLimited')
              : data?.error === 'empty_feedback'
                ? t('mobileBeta.errorEmptyFeedback')
                : (data?.message || t('mobileBeta.errorGeneric'));
        setV2Error(message);
        return;
      }
      trackEvent('v2_beta_feedback_submitted', {
        preference: v2Preference ?? 'unrated',
        has_text: v2Feedback.trim().length > 0,
      });
      setV2Done(true);
    } catch {
      setV2Error(t('mobileBeta.errorGeneric'));
    } finally {
      setV2Submitting(false);
    }
  };

  const emailLabel = platform === 'android'
    ? t('mobileBeta.emailLabelGoogle')
    : platform === 'both'
      ? t('mobileBeta.emailLabelBoth')
      : t('mobileBeta.emailLabel');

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
      <div className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-black/10 bg-[var(--canvas)] p-6 text-[var(--evergreen)] shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label={t('mobileBeta.close')}
          className="absolute right-4 top-4 rounded-lg p-1.5 text-[var(--evergreen)]/60 transition-colors hover:bg-black/5 hover:text-[var(--evergreen)]"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="mb-4 flex items-center gap-2.5 pr-8">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--evergreen)] text-[var(--canvas)]">
            {activeTab === 'mobile' ? <Smartphone className="h-5 w-5" /> : <Globe className="h-5 w-5" />}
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

        {/* Two-tab switcher: Mobile App (iOS & Google Play) vs Website v2 & Feedback */}
        <div
          className="mb-4 grid grid-cols-2 gap-1.5 rounded-xl bg-black/5 p-1"
          role="tablist"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'mobile'}
            onClick={() => setActiveTab('mobile')}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
              activeTab === 'mobile'
                ? 'bg-[var(--evergreen)] text-[var(--canvas)] shadow-xs'
                : 'text-[var(--evergreen)]/75 hover:text-[var(--evergreen)]'
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" />
            {t('mobileBeta.tabMobile')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'v2'}
            onClick={() => setActiveTab('v2')}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
              activeTab === 'v2'
                ? 'bg-[var(--evergreen)] text-[var(--canvas)] shadow-xs'
                : 'text-[var(--evergreen)]/75 hover:text-[var(--evergreen)]'
            }`}
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            {t('mobileBeta.tabV2')}
          </button>
        </div>

        {activeTab === 'mobile' ? (
          result ? (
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
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('v2')}
                  className="flex-1 rounded-xl border border-black/15 bg-white px-4 py-2.5 text-xs font-semibold text-[var(--evergreen)] transition-colors hover:bg-black/5"
                >
                  {t('mobileBeta.tryV2Cta')}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 rounded-xl bg-[var(--evergreen)] px-4 py-2.5 text-sm font-semibold text-[var(--canvas)] transition-opacity hover:opacity-90"
                >
                  {t('mobileBeta.done')}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleMobileSubmit} className="space-y-3.5">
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
                      className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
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
                <label htmlFor="beta-email-input" className="block text-xs font-semibold">
                  {emailLabel}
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

              <div className="space-y-1.5">
                <label htmlFor="beta-mobile-note" className="block text-xs font-semibold">
                  {t('mobileBeta.mobileFeedbackLabel')}
                </label>
                <textarea
                  id="beta-mobile-note"
                  rows={2}
                  maxLength={MAX_FEEDBACK_CHARS}
                  value={mobileNote}
                  onChange={(event) => setMobileNote(event.target.value)}
                  placeholder={t('mobileBeta.mobileFeedbackPlaceholder')}
                  className="w-full resize-y rounded-xl border border-black/15 bg-white px-3.5 py-2 text-xs text-[var(--evergreen)] outline-none transition-colors focus:border-[var(--trail-orange)]"
                />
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
          )
        ) : v2Done ? (
          <div className="space-y-4 py-2">
            <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-emerald-900">
                  {t('mobileBeta.v2SuccessTitle')}
                </p>
                <p className="text-xs leading-relaxed text-emerald-900/80">
                  {t('mobileBeta.v2SuccessBody')}
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setV2Done(false);
                  setV2Feedback('');
                }}
                className="flex-1 rounded-xl border border-black/15 bg-white px-4 py-2.5 text-xs font-semibold text-[var(--evergreen)] transition-colors hover:bg-black/5"
              >
                {t('mobileBeta.v2SendMore')}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="flex-1 rounded-xl bg-[var(--evergreen)] px-4 py-2.5 text-sm font-semibold text-[var(--canvas)] transition-opacity hover:opacity-90"
              >
                {t('mobileBeta.done')}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleV2FeedbackSubmit} className="space-y-3.5">
            {/* Website v2 launch card */}
            <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--evergreen)]/15 bg-white p-3.5">
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs font-bold text-[var(--evergreen)]">
                  {t('mobileBeta.v2CardTitle')}
                </p>
                <p className="text-[11px] leading-snug text-[var(--evergreen)]/75">
                  {t('mobileBeta.v2CardBody')}
                </p>
              </div>
              <a
                href={WEBSITE_V2_URL}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => trackEvent('v2_beta_clicked', { location: 'beta_modal' })}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--evergreen)] px-3 py-2 text-xs font-semibold text-[var(--canvas)] transition-opacity hover:opacity-90"
              >
                {t('mobileBeta.v2OpenButton')}
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>

            {/* More or less comparison question */}
            <div className="space-y-1.5">
              <span className="block text-xs font-semibold">
                {t('mobileBeta.v2Question')}
              </span>
              <div className="grid grid-cols-2 gap-2">
                {([
                  { id: 'much_more', label: t('mobileBeta.v2MuchMore') },
                  { id: 'more', label: t('mobileBeta.v2More') },
                  { id: 'same', label: t('mobileBeta.v2Same') },
                  { id: 'less', label: t('mobileBeta.v2Less') },
                ] as const).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setV2Preference(option.id)}
                    aria-pressed={v2Preference === option.id}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                      v2Preference === option.id
                        ? 'border-[var(--evergreen)] bg-[var(--evergreen)] text-[var(--canvas)]'
                        : 'border-black/15 bg-white text-[var(--evergreen)] hover:bg-black/5'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Generous multi-line feedback textarea */}
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between">
                <label htmlFor="beta-v2-feedback" className="block text-xs font-semibold">
                  {t('mobileBeta.v2FeedbackLabel')}
                </label>
                <span className="text-[10px] tabular-nums text-[var(--evergreen)]/50">
                  {v2Feedback.length} / {MAX_FEEDBACK_CHARS}
                </span>
              </div>
              <textarea
                id="beta-v2-feedback"
                rows={6}
                maxLength={MAX_FEEDBACK_CHARS}
                value={v2Feedback}
                onChange={(event) => setV2Feedback(event.target.value)}
                placeholder={t('mobileBeta.v2FeedbackPlaceholder')}
                className="w-full resize-y rounded-xl border border-black/15 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-[var(--evergreen)] outline-none transition-colors focus:border-[var(--trail-orange)]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="beta-v2-email" className="block text-xs font-semibold">
                {t('mobileBeta.v2EmailLabel')}
              </label>
              <input
                id="beta-v2-email"
                type="email"
                value={v2Email}
                onChange={(event) => setV2Email(event.target.value)}
                placeholder={t('mobileBeta.emailPlaceholder')}
                className="w-full rounded-xl border border-black/15 bg-white px-3.5 py-2 text-sm text-[var(--evergreen)] outline-none transition-colors focus:border-[var(--trail-orange)]"
              />
            </div>

            {v2Error ? (
              <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-700">
                {v2Error}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={v2Submitting}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--trail-orange)] px-4 py-2.5 text-sm font-semibold text-[var(--canvas)] transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              {v2Submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {v2Submitting ? t('mobileBeta.v2Submitting') : t('mobileBeta.v2Submit')}
            </button>
          </form>
        )}
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
}
