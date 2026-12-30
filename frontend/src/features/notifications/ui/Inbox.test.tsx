import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { Account, type Profile } from '../../../shared/api/queries';
import { api, RequestError, type Read } from '../../../shared/api/client';
import { NoticeBell } from './Bell';
import { Inbox, Summary } from './Inbox';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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

function show(notices: Notice[], view: ReactNode = <Inbox />, profile: Profile = user) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const scope = [1, profile.id, profile.role];
  client.setQueryData([...scope, 'notifications'], notices);
  client.setQueryData([...scope, 'home'], {
    unread: notices.filter((item) => !item.read).length,
    notifications: notices,
  });
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user: profile, generation: 1 }}>{view}</Account.Provider>
    </QueryClientProvider>,
  );
  return client;
}

it.each([true, false])('opens the exact homework and published month (summary: %s)', (summary) => {
  const lesson = { ...returned, kind: 'upcoming', key: 'soon', title: 'Скоро занятие', block_id: null };
  show([returned, report, lesson], summary ? <Summary /> : <Inbox />);
  for (const [name, href] of [
    [returned.title, '#work/8/15'],
    [report.title, '#progress/3/2031-04'],
    [lesson.title, '#lesson/8'],
  ] as const) {
    expect(screen.getByRole('link', { name }).getAttribute('href')).toBe(href);
  }
});

it('keeps already read and legacy events accessible without guessing from their titles', () => {
  show([
    { ...returned, read: true },
    { ...returned, key: 'old', title: 'Старое задание', block_id: null },
    { ...report, title: 'Опубликован отчёт · 2031-04', report_month: null },
    { ...report, key: 'invalid', report_month: '2031-13' },
  ]);
  expect(screen.getByRole('link', { name: returned.title }).getAttribute('href')).toBe('#work/8/15');
  expect(screen.getByRole('link', { name: 'Старое задание' }).getAttribute('href')).toBe('#lesson/8');
  for (const link of screen.getAllByRole('link', { name: /отчёт/i }))
    expect(link.getAttribute('href')).toBe('#progress');
});

it.each([true, false])('retries one receipt in place during a lesson (mobile: %s)', async (mobile) => {
  vi.stubGlobal('matchMedia', () => ({
    matches: mobile,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const post = vi
    .spyOn(api, 'POST')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ data: {}, response: new Response() });
  vi.spyOn(api, 'GET').mockImplementation(async (path) => {
    const read = post.mock.calls.length === 2;
    const items = [{ ...returned, read }, report];
    return {
      data:
        path === '/api/v2/home'
          ? { unread: read ? 1 : 2, notifications: items }
          : { items, next_cursor: null },
      response: new Response(),
    };
  });
  show([returned, report], <NoticeBell inRoom />);
  const bell = screen.getByRole('button', { name: 'Уведомления' });
  fireEvent.click(bell);
  const panel = screen.getByRole('dialog');
  expect(panel.tagName).toBe(mobile ? 'DIALOG' : 'SECTION');
  const link = screen.getByRole('link', { name: returned.title });
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toContain('noopener');
  fireEvent.click(screen.getByRole('button', { name: /Отметить прочитанным.*Essay/ }));
  expect((await screen.findByRole('alert')).textContent).toContain('Не удалось');
  expect(screen.getByRole('status').textContent).toContain('· 2');
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  await screen.findByText('Непрочитанные · 1');
  await waitFor(() => expect(screen.getByRole('img').getAttribute('aria-label')).toContain(': 1'));
  expect(post.mock.calls).toEqual([
    ['/api/v2/notifications/read', expect.objectContaining({ body: { keys: [returned.key] } })],
    ['/api/v2/notifications/read', expect.objectContaining({ body: { keys: [returned.key] } })],
  ]);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: /Отметить прочитанным.*Essay/ })).toBeNull();
  expect(screen.getByRole('link', { name: returned.title }).getAttribute('href')).toBe('#work/8/15');
  expect(screen.getByRole('dialog')).toBe(panel);
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
  expect(document.activeElement).toBe(bell);
});

it('keeps teacher reminders tied to the correct pupil, ledger and submitted work', () => {
  const teacher: Profile = {
    id: 1,
    name: 'Преподаватель',
    role: 'teacher',
    student_id: null,
    version: 1,
    timezone: 'UTC',
    studio: {
      name: 'Тест',
      default_language: 'ru' as const,
      slogan: '',
      teacher: '',
      timezone: 'UTC',
      messenger_url: '',
      mascot: true,
      duration: 60,
      voice_minutes: 10,
      version: 1,
    },
  };
  show(
    [
      {
        ...report,
        key: 'low',
        kind: 'balance',
        title: 'Осталось занятий · 0',
        report_month: null,
        student_id: 7,
        student_name: 'Аня',
      },
      {
        ...returned,
        key: 'done',
        kind: 'submitted',
        title: 'Сдано задание · Essay',
        student_id: 8,
        student_name: 'Саша',
        due: '2031-02-14',
        read: true,
      },
    ],
    <NoticeBell inRoom={false} />,
    teacher,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Уведомления' }));
  const balance = screen.getByRole('link', { name: /Пора пополнить баланс.*Аня.*Осталось занятий · 0/ });
  expect(balance.getAttribute('href')).toBe('#billing/7');
  const work = screen.getByRole('link', { name: /Сдано задание.*Саша.*Срок сдачи · 14 февраля/ });
  expect(work.getAttribute('href')).toBe('#work/8/15');
  expect(work.getAttribute('target')).toBeNull();
  expect(screen.getAllByRole('button', { name: /Отметить прочитанным/ })).toHaveLength(1);
});

it('keeps acknowledged batches read if both the next batch and the refresh fail', async () => {
  const items = Array.from({ length: 101 }, (_, index) => ({ ...returned, key: 'task-' + index }));
  const success = { data: {}, response: new Response() };
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValueOnce(success)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(success);
  vi.spyOn(api, 'GET')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({
      data: { items: items.map((item) => ({ ...item, read: true })), next_cursor: null },
      response: new Response(),
    });
  show(items);
  fireEvent.click(screen.getByText('Прочитать все'));
  await screen.findByText(/Проверьте список и повторите/);
  expect(screen.getByRole('status').textContent).toBe('Непрочитанные · 1');
  fireEvent.click(screen.getByText('Прочитать все'));
  await screen.findByText('Непрочитанные · 0');
  expect(post).toHaveBeenCalledTimes(3);
  const expected = [items.slice(0, 100).map((item) => item.key), ['task-100'], ['task-100']];
  expected.forEach((keys, index) => {
    expect(post).toHaveBeenNthCalledWith(
      index + 1,
      '/api/v2/notifications/read',
      expect.objectContaining({ body: { keys } }),
    );
  });
});

it('hides cached rows and the unread count when access is revoked', async () => {
  vi.spyOn(api, 'GET').mockRejectedValue(new RequestError(403, 'denied', 'Нет доступа'));
  const client = show([report], <NoticeBell inRoom={false} />);
  const bell = screen.getByRole('button', { name: 'Уведомления' });
  fireEvent.click(bell);
  expect(screen.getByText(report.title)).toBeTruthy();
  await act(() => client.invalidateQueries());
  await screen.findByText('Нет доступа');
  expect(screen.queryByText(report.title)).toBeNull();
  expect(bell.hasAttribute('aria-describedby')).toBe(false);
});
