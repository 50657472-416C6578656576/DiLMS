import { locale, tr } from '../i18n';
import { Temporal } from '@js-temporal/polyfill';
import { RequestError } from '../api/client';
export function local(iso: string, zone: string) {
  return Temporal.Instant.from(iso)
    .toZonedDateTimeISO(zone)
    .toPlainDateTime()
    .toString({ smallestUnit: 'minute' });
}
export function asZoned(value: string, timeZone: string, days = 0) {
  try {
    return Temporal.PlainDateTime.from(value)
      .add({ days })
      .toZonedDateTime(timeZone, { disambiguation: 'reject' })
      .toString({ timeZoneName: 'never', smallestUnit: 'second' });
  } catch {
    throw new RequestError(
      422,
      'calendar.dst',
      tr(
        'Такое местное время отсутствует или встречается дважды. Выберите другое время или часовой пояс.',
      ),
    );
  }
}
export function dateLabel(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}
export function today(zone: string) {
  return Temporal.Now.plainDateISO(zone).toString();
}
export function monthAt(month: string, step: number) {
  return Temporal.PlainYearMonth.from(month).add({ months: step }).toString();
}
export function monthRange(month: string, zone: string) {
  return {
    from: asZoned(month + '-01T00:00', zone),
    to: asZoned(monthAt(month, 1) + '-01T00:00', zone),
  };
}

export function dateOnly(iso: string) {
  return new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(iso + 'T00:00:00Z'));
}
