import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AnimatedInfoPanel } from './AnimatedInfoPanel';

vi.mock('./InfoPanel', () => ({ InfoPanel: () => <div>Info content</div> }));

it('renders the panel from the start and keeps it inert while closed', () => {
  const view = render(<AnimatedInfoPanel open={false} onClose={() => {}} />);
  const panel = screen.getByText('Info content').parentElement!;
  const wrapper = panel.parentElement!;
  expect(wrapper).toHaveClass('w-0');
  expect(panel).toHaveAttribute('inert');
  expect(panel).toHaveAttribute('aria-hidden', 'true');

  view.rerender(<AnimatedInfoPanel open onClose={() => {}} />);
  expect(wrapper).toHaveClass('w-80');
  expect(panel).not.toHaveAttribute('inert');
  expect(panel).toHaveAttribute('aria-hidden', 'false');
});
