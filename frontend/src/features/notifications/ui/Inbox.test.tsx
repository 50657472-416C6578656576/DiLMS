import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Account, type Profile } from '../../../shared/api/queries';
import type { Read } from '../../../shared/api/client';
import { Inbox, Summary } from './Inbox';

afterEach(cleanup);

const user: Profile = {
  id: 2,
  role: 'student',
  student_id: 3,
  name: 'Student',
  timezone: 'UTC',
  version: 1,
  messenger_url: '',
};
type Notice = Read<'/api/v2/notifications'>['items'][number];
const returned: Notice = {
  key: 'returned',
  kind: 'returned',
  title: 'Нужна доработка · Essay',
  lesson_id: 8,
  block_id: 15,
  report_month: null,
  read: false,
  due: null,
  starts_at: null,
  student_id: null,
  student_name: null,
};
const report: Notice = {
  key: 'report',
  kind: 'report',
  title: 'Отчёт за апрель',
  lesson_id: null,
  block_id: null,
  report_month: '2031-04',
  read: false,
  due: null,
  starts_at: null,
  student_id: null,
  student_name: null,
};

function show(notices: Notice[], summary: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const scope = [1, user.id, user.role];
  client.setQueryData([...scope, 'notifications'], notices);
  client.setQueryData([...scope, 'home'], { unread: notices.length, notifications: notices });
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        {summary ? <Summary /> : <Inbox />}
      </Account.Provider>
    </QueryClientProvider>,
  );
}

it.each([true, false])('opens the exact homework and published month (summary: %s)', (summary) => {
  const lesson = { ...returned, kind: 'upcoming', key: 'soon', title: 'Скоро занятие', block_id: null };
  show([returned, report, lesson], summary);
  for (const [name, href] of [
    [returned.title, '#work/8/15'],
    [report.title, '#progress/3/2031-04'],
    [lesson.title, '#lesson/8'],
  ] as const) {
    expect(screen.getByRole('link', { name }).getAttribute('href')).toBe(href);
  }
});

it('keeps already read and legacy events accessible without guessing from their titles', () => {
  show(
    [
      { ...returned, read: true },
      { ...returned, key: 'old', title: 'Старое задание', block_id: null },
      { ...report, title: 'Опубликован отчёт · 2031-04', report_month: null },
      { ...report, key: 'invalid', report_month: '2031-13' },
    ],
    false,
  );
  expect(screen.getByRole('link', { name: returned.title }).getAttribute('href')).toBe('#work/8/15');
  expect(screen.getByRole('link', { name: 'Старое задание' }).getAttribute('href')).toBe('#lesson/8');
  for (const link of screen.getAllByRole('link', { name: /отчёт/i }))
    expect(link.getAttribute('href')).toBe('#progress');
});
