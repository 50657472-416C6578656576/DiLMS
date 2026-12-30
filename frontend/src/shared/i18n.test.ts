import { afterEach, expect, it, vi } from 'vitest';
import en from './locale/en.json';
import { guestLanguage, setGuestLanguage } from './api/initialSession';

afterEach(() => {
  sessionStorage.clear();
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
it('uses only an explicit pre-login choice in the current tab', () => {
  expect(guestLanguage()).toBeUndefined();
  sessionStorage.setItem('dilms.guestLanguage', 'fr');
  expect(guestLanguage()).toBeUndefined();
  expect(setGuestLanguage('en')).toBe(true);
  expect(guestLanguage()).toBe('en');
  setGuestLanguage();
  expect(guestLanguage()).toBeUndefined();
});
it('interpolates user text literally without translating or parsing it twice', async () => {
  setGuestLanguage('en');
  vi.resetModules();
  const { tr, locale } = await import('./i18n');
  expect(locale).toBe('en-GB');
  expect(tr('Строка {0}, столбец {1}', 1, 2)).toBe('Row 1, column 2');
  expect(tr('Озвучить «{0}»', 'Урок {0} $&')).toBe('Listen to “Урок {0} $&”');
});
