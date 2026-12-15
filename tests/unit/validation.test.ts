import { describe, expect, it } from 'vitest';
import {
  ANSWER_MAX,
  NAME_MAX,
  PHOTO_MAX_CHARS,
  invalidAnswerIndexes,
  isAcceptablePhoto,
  normaliseAnswers,
  normaliseName,
  personLabel,
} from '../../src/features/pisga/services/validation';
import { galaxyLayout } from '../../src/features/pisga/participant/WaitingScreen';
import { drawForecast } from '../../src/features/pisga/admin/ConfirmDrawDialog';
import { displayUrl, formatCreated } from '../../src/features/pisga/admin/format';
import { boldParts, copy, fill } from '../../src/features/pisga/content';

describe('name validation', () => {
  it('trims and collapses whitespace', () => {
    expect(normaliseName('  דנה   כהן ')).toBe('דנה כהן');
  });
  it('rejects empty and over-long names', () => {
    expect(normaliseName('   ')).toBeNull();
    expect(normaliseName('א'.repeat(NAME_MAX))).toHaveLength(NAME_MAX);
    expect(normaliseName('א'.repeat(NAME_MAX + 1))).toBeNull();
  });
});

describe('answer validation', () => {
  it('flags blank and over-long answers by index', () => {
    expect(invalidAnswerIndexes(['a', ' ', 'c', 'x'.repeat(ANSWER_MAX + 1)])).toEqual([1, 3]);
    expect(invalidAnswerIndexes(['a', 'b', 'c', 'x'.repeat(ANSWER_MAX)])).toEqual([]);
  });
  it('normalises a complete card and refuses an incomplete one', () => {
    expect(normaliseAnswers([' a ', 'b\r\nc', 'd', 'e'])).toEqual(['a', 'b\nc', 'd', 'e']);
    expect(normaliseAnswers(['a', '', 'c', 'd'])).toBeNull();
    expect(normaliseAnswers(['a', 'b', 'c'])).toBeNull();
  });
});

describe('photo validation', () => {
  it('accepts a small JPEG data URL and nothing else', () => {
    const body = 'A'.repeat(200);
    expect(isAcceptablePhoto(`data:image/jpeg;base64,/9j/${body}`)).toBe(true);
    expect(isAcceptablePhoto(`data:image/jpeg;base64,/9j/${body}==`)).toBe(true);
    expect(isAcceptablePhoto(`data:image/png;base64,iVBORw0KGgo${body}`)).toBe(false);
    expect(isAcceptablePhoto(`data:image/svg+xml;base64,${body}`)).toBe(false);
    expect(isAcceptablePhoto(`data:image/jpeg;base64,iVBOR${body}`)).toBe(false);
    expect(isAcceptablePhoto(`data:image/jpeg;base64,/9j/${body}"><script>`)).toBe(false);
    expect(isAcceptablePhoto('data:image/jpeg;base64,/9j/AA')).toBe(false);
    expect(isAcceptablePhoto(`data:image/jpeg;base64,/9j/${'A'.repeat(PHOTO_MAX_CHARS)}`)).toBe(false);
  });
});

describe('duplicate names', () => {
  it('adds the short code only when the name is not unique', () => {
    expect(personLabel({ name: 'דנה', shortCode: 'K2', showCode: true })).toBe('דנה K2');
    expect(personLabel({ name: 'דנה', shortCode: 'K2', showCode: false })).toBe('דנה');
  });
});

describe('waiting galaxy', () => {
  it('shows only other people, capped at 17 cards', () => {
    expect(galaxyLayout({ joined: 1, submitted: 1 })).toEqual({ inner: 0, outer: 0, ready: 0 });
    expect(galaxyLayout({ joined: 5, submitted: 3 })).toEqual({ inner: 4, outer: 0, ready: 2 });
    expect(galaxyLayout({ joined: 18, submitted: 12 })).toEqual({ inner: 6, outer: 11, ready: 11 });
    const big = galaxyLayout({ joined: 100, submitted: 50 });
    expect(big.inner + big.outer).toBe(17);
    expect(big.ready).toBeGreaterThan(0);
    expect(big.ready).toBeLessThan(17);
  });
  it('falls back to a neutral layout when counts are hidden', () => {
    const layout = galaxyLayout(null);
    expect(layout.inner + layout.outer).toBe(17);
  });
});

describe('facilitator helpers', () => {
  it('writes the forecast for every group shape', () => {
    expect(drawForecast(1)).toBe(copy.admin.dialogForecastOne);
    expect(drawForecast(2)).toBe('צפי: זוג אחד.');
    expect(drawForecast(3)).toBe('צפי: שלישייה אחת.');
    expect(drawForecast(5)).toBe('צפי: זוג אחד ושלישייה אחת.');
    expect(drawForecast(7)).toBe('צפי: 2 זוגות ושלישייה אחת.');
    expect(drawForecast(20)).toBe('צפי: 10 זוגות.');
  });
  it('formats times and links', () => {
    const now = new Date(2026, 11, 15, 12, 0);
    expect(formatCreated(new Date(2026, 11, 15, 9, 40).toISOString(), now)).toBe('09:40');
    expect(formatCreated(new Date(2026, 11, 14, 16, 5).toISOString(), now)).toBe('14.12.2026 · 16:05');
    expect(displayUrl('https://example.org/join/ABCD')).toBe('example.org/join/ABCD');
  });
});

describe('content layer', () => {
  it('keeps the four questions exactly as approved', () => {
    expect(copy.card.questions.map((q) => q.title)).toEqual([
      'החלטה ששינתה את מסלול חיי',
      'יכולות עתידיות שארצה שיהיו לי',
      'תחום חדש שהייתי רוצה לחקור ולהתנסות בו',
      'אם לא הייתי מנהל/ת במכבי, הייתי...',
    ]);
  });
  it('fills placeholders and splits bold markers', () => {
    expect(fill('{a} מתוך {b}', { a: 1, b: 2 })).toBe('1 מתוך 2');
    expect(fill('{missing}', {})).toBe('{missing}');
    expect(boldParts('x **y** z')).toEqual([
      { text: 'x ', bold: false },
      { text: 'y', bold: true },
      { text: ' z', bold: false },
    ]);
  });
});
