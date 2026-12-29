import { useState } from 'react';
import { Smartphone } from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
import { trackEvent } from '@/utils/analytics';
import { MobileBetaModal, type BetaModalTab } from './MobileBetaModal';

function initialTabFromUrl(): BetaModalTab | null {
  if (typeof window === 'undefined') return null;
  const beta = new URLSearchParams(window.location.search).get('beta')?.toLowerCase();
  if (beta === 'v2' || beta === 'feedback') return 'v2';
  if (beta === '1' || beta === 'true' || beta === 'app') return 'mobile';
  return null;
}

export function MobileBetaButton() {
  const { t } = useI18n();
  const [initialTab] = useState<BetaModalTab | null>(initialTabFromUrl);
  const [open, setOpen] = useState(() => initialTab !== null);

  const handleOpen = () => {
    trackEvent('mobile_beta_opened', { location: 'header' });
    setOpen(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        title={t('mobileBeta.badgeTitle')}
        className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-2 py-1 text-xs font-semibold text-[var(--canvas)] transition-colors hover:bg-white/20 sm:px-2.5 sm:py-1.5 sm:text-xs"
      >
        <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
        </span>
        <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">{t('mobileBeta.badge')}</span>
        <span className="sm:hidden">{t('mobileBeta.badgeShort')}</span>
      </button>
      {open ? <MobileBetaModal initialTab={initialTab ?? 'mobile'} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
