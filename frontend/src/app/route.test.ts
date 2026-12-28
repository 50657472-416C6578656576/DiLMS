import { expect, it } from 'vitest';
import { parseRoute, normalizeHash } from './route';
it('preserves V1 lesson and profile links and keeps a stable revision-independent block', () => {
  expect(parseRoute('#student/42/2027-02')).toMatchObject({
    section: 'student',
    id: 42,
    month: '2027-02',
  });
  expect(parseRoute('#lesson/88')).toMatchObject({ section: 'lesson', id: 88 });
  expect(parseRoute('#lesson/88/15')).toMatchObject({ section: 'lesson', id: 88, block: 15 });
  expect(parseRoute('#calendar/0/0/2027-03')).toMatchObject({
    section: 'calendar',
    id: 0,
    month: '2027-03',
  });
});
it.each([
  '#invite/token',
  '#calendar/day/2030-02-29',
  '#calendar/day/invalid',
  '#student/0',
  '#student/123/2027-99',
  '#lesson/9007199254740992',
  '#student/2/2027-02/private',
  '#lesson/1/secret',
  '#oauth/callback',
])('discards obsolete or malformed links %s', (hash) => {
  expect(normalizeHash(hash)).toBe('');
});
it('keeps actionable links for assignments, lesson forms, reports and filtered queues', () => {
  expect(parseRoute('#work/23/45')).toMatchObject({ section: 'work', id: 23, block: 45 });
  expect(parseRoute('#calendar/0/new')).toMatchObject({ section: 'calendar', id: 0, action: 'new' });
  expect(parseRoute('#calendar/2/series/2028-04')).toMatchObject({
    section: 'calendar',
    id: 2,
    month: '2028-04',
    action: 'series',
  });
  expect(parseRoute('#works/5/homework')).toMatchObject({ section: 'works', id: 5, action: 'homework' });
  expect(parseRoute('#works/done')).toMatchObject({ section: 'works', id: 0, action: 'done' });
  expect(parseRoute('#progress/5/2028-04')).toMatchObject({
    section: 'progress',
    id: 5,
    month: '2028-04',
  });
});
it.each([
  '#work/1/0',
  '#work/1',
  '#work/1/2/token',
  '#works/3/token',
  '#works/done/token',
  '#calendar/1/private',
  '#progress/1/2028-13',
])('drops invalid activity routes %s', (hash) => expect(normalizeHash(hash)).toBe(''));

it('resolves old dictionary shortcuts and bookmarks to exact words', () => {
  expect(parseRoute('#vocabulary/quick').section).toBe('quick');
  expect(parseRoute('#vocabulary/word/12')).toMatchObject({ section: 'words', id: 0, block: 12 });
  for (const route of ['#vocabulary/8/12', '#words/8/12'])
    expect(parseRoute(route)).toMatchObject({ section: 'words', id: 8, block: 12 });
  expect(normalizeHash('#words/8/12/other')).toBe('');
});
