import { InfoPanel } from './InfoPanel';

export function AnimatedInfoPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <div
      className={`h-full shrink-0 overflow-hidden transition-[width] duration-[400ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${open ? 'w-80' : 'w-0'}`}
    >
      <div id="trailreplay-info-panel" className="h-full w-80" inert={!open} aria-hidden={!open}>
        <InfoPanel onClose={onClose} />
      </div>
    </div>
  );
}
