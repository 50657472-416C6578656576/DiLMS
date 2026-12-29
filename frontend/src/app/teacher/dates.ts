import { locale, tr } from '../../shared/i18n';
import { Temporal } from '@js-temporal/polyfill';
import type { Lesson } from '../../features/planning';
import { local } from '../../shared/lib/time';

export function shortDate(day: string, current: string) {
  if (day === current) return tr('Сегодня');
  return new Date(day).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    ...(day.slice(0, 4) === current.slice(0, 4) ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  });
}

export function meetingTime(lesson: Lesson, zone: string, current: string) {
  const start = local(lesson.start, zone);
  const end = new Date(Date.parse(lesson.start) + lesson.duration * 60_000).toISOString();
  return (
    shortDate(start.slice(0, 10), current) + ', ' + start.slice(11) + '–' + local(end, zone).slice(11)
  );
}

export function timeDifference(start: string, studentZone: string, teacherZone: string) {
  if (!studentZone || studentZone === teacherZone) return '';
  const instant = Temporal.Instant.from(start);
  const offset = (zone: string) => instant.toZonedDateTimeISO(zone).offsetNanoseconds / 60_000_000_000;
  const minutes = offset(studentZone) - offset(teacherZone);
  if (!minutes) return '';
  const absolute = Math.abs(minutes);
  const fraction = absolute % 60 ? ':' + String(absolute % 60).padStart(2, '0') : '';
  return (minutes < 0 ? '−' : '+') + Math.floor(absolute / 60) + fraction + tr(' ч');
}
