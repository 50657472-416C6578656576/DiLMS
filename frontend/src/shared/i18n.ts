export type Language = 'ru' | 'en';
export function readLanguage(): Language {
  try {
    return document.cookie.split(';').some((part) => part.trim() === 'dilms_language=en') ? 'en' : 'ru';
  } catch {
    return 'ru';
  }
}

// A language change restarts the UI, including module-level labels and Intl formatters.
export const language = readLanguage();
export const locale = language === 'en' ? 'en-GB' : 'ru-RU';
const english = language === 'en' ? (await import('./locale/en.json')).default : undefined;
type Message = keyof NonNullable<typeof english>;

export function tr(source: Message, ...values: unknown[]): string {
  const pattern = english?.[source] ?? source;
  return values.length
    ? pattern.replace(/\{(\d+)\}/g, (_, index: string) => String(values[Number(index)]))
    : pattern;
}
