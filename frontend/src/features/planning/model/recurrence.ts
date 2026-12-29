import { tr } from '../../../shared/i18n';
import { Temporal } from '@js-temporal/polyfill';
import { asZoned } from '../../../shared/lib/time';
import { RequestError } from '../../../shared/api/client';

export function localDates(start: string, weekdays: number[], count: number) {
  if (
    !Number.isInteger(count) ||
    count < 2 ||
    count > 52 ||
    !weekdays.some((day) => Number.isInteger(day) && day >= 1 && day <= 7)
  )
    throw new RequestError(422, 'calendar.days', tr('Выберите дни недели и число занятий от 2 до 52.'));
  const base = Temporal.PlainDateTime.from(start);
  const dates: Temporal.PlainDateTime[] = [];
  for (let offset = 0; dates.length < count; offset++) {
    const date = base.add({ days: offset });
    if (weekdays.includes(date.dayOfWeek)) dates.push(date);
  }
  return dates;
}

export function recurrence(start: string, zone: string, weekdays: number[], count: number) {
  return localDates(start, weekdays, count).map((date) => asZoned(date.toString(), zone));
}
