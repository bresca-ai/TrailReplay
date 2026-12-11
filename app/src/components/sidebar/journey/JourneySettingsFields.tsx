import { ChevronDown, type LucideIcon } from 'lucide-react';
import type { PropsWithChildren } from 'react';

export function JourneySettingsSection({ title, summary, icon: Icon, open, children }: PropsWithChildren<{
  title: string;
  summary?: string;
  icon: LucideIcon;
  open?: boolean;
}>) {
  return (
    <details className="group/section rounded-xl border border-[var(--evergreen)]/15 bg-white/20" open={open}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2.5 rounded-xl px-3 py-2 text-[var(--evergreen)] hover:bg-[var(--evergreen)]/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--trail-orange)] [&::-webkit-details-marker]:hidden">
        <Icon className="h-4 w-4 shrink-0 text-[var(--trail-orange)]" aria-hidden="true" />
        <span className="min-w-0 flex-1 text-xs font-bold">{title}</span>
        {summary && <span className="shrink-0 text-xs tabular-nums text-[var(--evergreen-70)]">{summary}</span>}
        <ChevronDown className="h-4 w-4 shrink-0 text-[var(--evergreen-60)] transition-transform group-open/section:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
      </summary>
      <div className="space-y-3 border-t border-[var(--evergreen)]/10 p-3">{children}</div>
    </details>
  );
}

export function JourneySettingsDisclosure({ title, summary, icon: Icon, children }: PropsWithChildren<{
  title: string;
  summary?: string;
  icon?: LucideIcon;
}>) {
  return (
    <details className="group/disclosure border-t border-[var(--evergreen)]/15">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-[var(--evergreen)] hover:text-[var(--trail-orange)] focus-visible:outline-2 focus-visible:outline-[var(--trail-orange)] [&::-webkit-details-marker]:hidden">
        {Icon && <Icon className="h-4 w-4 shrink-0 text-[var(--trail-orange)]" aria-hidden="true" />}
        <span className="min-w-0 flex-1 text-xs font-semibold">{title}</span>
        {summary && <span className="text-xs tabular-nums text-[var(--evergreen-70)]">{summary}</span>}
        <ChevronDown className="h-4 w-4 shrink-0 text-[var(--evergreen-60)] transition-transform group-open/disclosure:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
      </summary>
      <div className="space-y-2 pb-2">{children}</div>
    </details>
  );
}

export function PlaceColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-xs font-medium text-[var(--evergreen)]">
      {label}
      <input
        type="color"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 w-12 shrink-0 cursor-pointer rounded-md border border-[var(--evergreen)]/25 bg-transparent p-1 focus-visible:outline-2 focus-visible:outline-[var(--trail-orange)]"
      />
    </label>
  );
}

export function ToggleRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 py-1 text-xs font-medium text-[var(--evergreen)]">
      <span className="leading-snug">{label}</span>
      <span className="relative inline-flex shrink-0 items-center">
        <input type="checkbox" className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0" checked={checked} onChange={event => onChange(event.target.checked)} />
        <span aria-hidden="true" className="h-6 w-10 rounded-full bg-[var(--evergreen)]/20 transition-colors peer-checked:bg-[var(--trail-orange)] peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--trail-orange)] peer-focus-visible:ring-offset-2" />
        <span aria-hidden="true" className="absolute left-1 h-4 w-4 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-4" />
      </span>
    </label>
  );
}

export function RangeSetting({ label, value, min, max, step, unit, displayValue, endLabels, onChange }: { label: string; value: number; min: number; max: number; step: number; unit?: string; displayValue?: string; endLabels?: [string, string]; onChange: (value: number) => void }) {
  return (
    <label className="block space-y-1.5 py-1">
      <span className="flex items-center justify-between gap-3 text-xs font-medium text-[var(--evergreen)]">
        <span className="leading-snug">{label}</span>
        <span aria-hidden="true" className="shrink-0 text-xs font-semibold tabular-nums text-[var(--evergreen-70)]">{displayValue ?? value}{unit && ` ${unit}`}</span>
      </span>
      <input aria-label={label} type="range" min={min} max={max} step={step} value={value} onChange={event => onChange(Number(event.target.value))}
        className="block h-5 w-full cursor-pointer accent-[var(--trail-orange)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--trail-orange)]" />
      {endLabels && (
        <span aria-hidden="true" className="flex justify-between gap-2 text-[11px] text-[var(--evergreen-60)]">
          <span>{endLabels[0]}</span>
          <span>{endLabels[1]}</span>
        </span>
      )}
    </label>
  );
}
