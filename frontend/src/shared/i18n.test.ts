import { afterEach, expect, it, vi } from 'vitest';
import en from './locale/en.json';
import { readLanguage } from './i18n';

afterEach(() => {
  document.cookie = 'dilms_language=; Max-Age=0; Path=/';
  vi.resetModules();
});
it('keeps interface translations complete and preserves all interpolation slots', () => {
  const slots = (s: string) => s.match(/\{\d+\}/g)?.sort() ?? [];
  for (const [key, translation] of Object.entries(en)) {
    expect(translation.trim(), key).toBeTruthy();
    expect(slots(translation), key).toEqual(slots(key));
    expect(translation, key).not.toEqual(key);
    // The Russian exercise example is learning content.
    if (!key.startsWith('Например, «Давай')) expect(translation, key).not.toMatch(/[а-яё]/iu);
  }
});
it('defaults to Russian and only accepts a known language', () => {
  document.cookie = 'dilms_language=fr; Path=/';
  expect(readLanguage()).toBe('ru');
  document.cookie = 'dilms_language=en; Path=/';
  expect(readLanguage()).toBe('en');
});
it('interpolates user text literally without translating or parsing it twice', async () => {
  document.cookie = 'dilms_language=en; Path=/';
  vi.resetModules();
  const { tr, locale } = await import('./i18n');
  expect(locale).toBe('en-GB');
  expect(tr('Строка {0}, столбец {1}', 1, 2)).toBe('Row 1, column 2');
  expect(tr('Озвучить «{0}»', 'Урок {0} $&')).toBe('Listen to “Урок {0} $&”');
});
