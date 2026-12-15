import { describe, expect, it } from 'vitest';
import { formatStatsDuration } from './units';

const HOUR = 3600;
const DAY = 24 * HOUR;

describe('formatStatsDuration', () => {
  it('keeps clock time under a day', () => {
    expect(formatStatsDuration(65)).toBe('1:05');
    expect(formatStatsDuration(5 * HOUR + 7 * 60)).toBe('5:07');
    expect(formatStatsDuration(DAY - 1)).toBe('23:59');
  });

  it('counts whole days from one day', () => {
    expect(formatStatsDuration(DAY)).toBe('1d');
    expect(formatStatsDuration(2 * DAY + 23 * HOUR)).toBe('2d');
    expect(formatStatsDuration(29 * DAY + 23 * HOUR)).toBe('29d');
  });

  it('counts whole weeks from 30 days', () => {
    expect(formatStatsDuration(30 * DAY)).toBe('4w');
    expect(formatStatsDuration(35 * DAY)).toBe('5w');
  });

  it('uses the language labels it is given', () => {
    expect(formatStatsDuration(3 * DAY, { day: 'j', week: 'sem' })).toBe('3j');
    expect(formatStatsDuration(60 * DAY, { day: 'd', week: 'sem' })).toBe('8sem');
  });
});
