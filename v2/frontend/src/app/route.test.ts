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
  '#student/0',
  '#student/123/2027-99',
  '#lesson/9007199254740992',
  '#student/2/2027-02/private',
  '#lesson/1/secret',
  '#oauth/callback',
])('discards obsolete or malformed links %s', (hash) => {
  expect(normalizeHash(hash)).toBe('');
});
