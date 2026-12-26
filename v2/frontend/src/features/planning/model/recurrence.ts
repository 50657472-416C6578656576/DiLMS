import { Temporal } from '@js-temporal/polyfill';
import { asZoned } from '../../../shared/lib/time';
import { RequestError } from '../../../shared/api/client';

export function recurrence(start: string, zone: string, weekdays: number[], count: number) {
  if (count < 2 || count > 52 || !weekdays.some((day) => day >= 1 && day <= 7))
    throw new RequestError(422, 'calendar.days', 'Выберите дни недели и число занятий от 2 до 52.');
  const base = Temporal.PlainDateTime.from(start);
  const dates: string[] = [];
  for (let offset = 0; dates.length < count; offset++) {
    if (weekdays.includes(base.add({ days: offset }).dayOfWeek))
      dates.push(asZoned(start, zone, offset));
  }
  return dates;
}
