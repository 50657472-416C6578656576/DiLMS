import { renderHook } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { expect, it, vi } from 'vitest';
import { parseRoute, normalizeHash, useRoute, workOrigin } from './route';

it.each(['#today', ''])('keeps an inbox navigation during startup from "%s"', (initial) => {
  history.replaceState(null, '', '/' + initial);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const { result, unmount } = renderHook(() => {
    // The address can change after the first render, before the hashchange subscription.
    useLayoutEffect(() => {
      history.replaceState(null, '', '/#inbox');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    }, []);
    return useRoute();
  });
  try {
    expect(result.current.section).toBe('inbox');
    expect(location.hash).toBe('#inbox');
  } finally {
    unmount();
    history.replaceState(null, '', '/');
  }
});

it('preserves V1 lesson and profile links and keeps a stable revision-independent block', () => {
  expect(parseRoute('#student/42/2027-02')).toMatchObject({
    section: 'student',
    id: 42,
    month: '2027-02',
  });
  expect(parseRoute('#bookmarks/7')).toMatchObject({ section: 'bookmarks', id: 7 });
  expect(parseRoute('#library')).toMatchObject({ section: 'library' });
  expect(parseRoute('#work')).toMatchObject({ section: 'works' });
  expect(parseRoute('#lesson/88')).toMatchObject({ section: 'lesson', id: 88 });
  expect(parseRoute('#lesson/88/15')).toMatchObject({ section: 'lesson', id: 88, block: 15 });
  expect(parseRoute('#calendar/0/0/2027-03')).toMatchObject({
    section: 'calendar',
    id: 0,
    month: '2027-03',
  });
});
it.each([
  '#bookmarks/7/secret',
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

it('keeps the explicit notification or work list as a return target and ignores invalid paths', () => {
  for (const hash of ['#inbox', '#works/3/warmup', '#practice']) expect(workOrigin(hash)).toBe(hash);
  for (const hash of ['#inbox/hidden', 'https://invalid.example', '#work/1/1', '#settings', null])
    expect(workOrigin(hash)).toBeUndefined();
});

it('recognizes only exact legacy dictionary, draft and homework addresses', () => {
  expect(parseRoute('#vocabulary')).toMatchObject({ section: 'words', id: 0 });
  expect(parseRoute('#vocabulary/7')).toMatchObject({ section: 'words', id: 7 });
  for (const section of ['homework', 'drafts']) {
    expect(parseRoute('#' + section + '/12')).toMatchObject({ section, id: 12 });
    for (const suffix of ['0', '12/13', '../7', '1abc', '9007199254740992'])
      expect(normalizeHash('#' + section + '/' + suffix)).toBe('');
  }
});
