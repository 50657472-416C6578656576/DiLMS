import { initialLanguage } from './api/initialSession';

export type Language = 'ru' | 'en';

// A language change restarts the UI, including module-level labels and Intl formatters.
export const language = initialLanguage();
export const locale = language === 'en' ? 'en-GB' : 'ru-RU';
const english = language === 'en' ? (await import('./locale/en.json')).default : undefined;
type Message = keyof NonNullable<typeof english>;

export function tr(source: Message, ...values: unknown[]): string {
  const pattern = english?.[source] ?? source;
  return values.length
    ? pattern.replace(/\{(\d+)\}/g, (_, index: string) => String(values[Number(index)]))
    : pattern;
}
