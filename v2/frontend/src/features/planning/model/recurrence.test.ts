import { expect, it } from 'vitest';
import { local, asZoned } from '../../../shared/lib/time';
import { recurrence } from './recurrence';

it('plans February across student and teacher time zones', () => {
  const series = recurrence('2027-02-01T10:00', 'Europe/Moscow', [2, 4], 8);
  expect(series.map((slot) => slot.slice(8, 10))).toEqual([
    '02',
    '04',
    '09',
    '11',
    '16',
    '18',
    '23',
    '25',
  ]);
  expect(local(series[2] ?? '', 'Asia/Almaty')).toBe('2027-02-09T12:00');
});
it('preserves local time through DST and rejects ambiguous or missing hours', () => {
  const series = recurrence('2027-03-21T11:00', 'Europe/Berlin', [7], 2);
  expect(series).toEqual(['2027-03-21T11:00:00+01:00', '2027-03-28T11:00:00+02:00']);
  expect(() => asZoned('2027-03-28T02:30', 'Europe/Berlin')).toThrow();
  expect(() => asZoned('2027-10-31T02:30', 'Europe/Berlin')).toThrow();
});
