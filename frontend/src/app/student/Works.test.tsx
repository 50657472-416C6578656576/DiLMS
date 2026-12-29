import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Assignment } from '../../features/practice';
import { api } from '../../shared/api/client';
import { Account, type Profile } from '../../shared/api/queries';
import { useRoute } from '../route';
import { Header } from '../shell/Header';
import { activeWorks, deadline, isActiveWork } from './work';
import Works from './Works';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  history.replaceState(null, '', '/');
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
const task: Assignment = {
  id: 5,
  lesson_id: 9,
  block_id: 12,
  block_revision_id: 4,
  material_id: 8,
  version: 1,
  kind: 'gap',
  prompt: 'A rainy ___',
  skill: 'Weather',
  mode: 'homework',
  status: 'draft',
  priority: false,
  retired: false,
  draft: null,
  draft_cleared: false,
  hint: null,
  due: null,
  options: [],
  attempts: [],
  assets: [],
  adaptation: null,
};

const step = {
  step: 2,
  prompt: 'Another ___',
  kind: 'choice',
  draft: null,
  draft_cleared: false,
  options: [{ id: 1, text: 'morning' }],
};
const adaptation = { completed: 1, released: 2, explanation: null, version: 2, current: step };

function RoutedWorks() {
  const { section, action } = useRoute();
  return <Works studentId={3} initial={action} practice={section === 'practice'} />;
}

function renderList(items: Assignment[], detail?: Assignment, header = false) {
  history.replaceState(null, '', '/#works');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const scope = [1, user.id, user.role];
  client.setQueryData([...scope, 'works', 3], items);
  client.setQueryData([...scope, 'lessons', 0, 'UTC', ''], [{ id: 9, title: 'Topic' }]);
  client.setQueryData([...scope, 'word-shortcut', 3], true);
  client.setQueryData([...scope, 'home'], { unread: 0 });
  client.setQueryData([...scope, 'independent', 3, null, 0], {
    items: [task],
    skills: [],
    history: { correct: 0, total: 0, assisted: 0 },
  });
  if (detail) client.setQueryData([...scope, 'assignment', detail.id], detail);
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        {header && <Header section="works" />}
        <RoutedWorks />
      </Account.Provider>
    </QueryClientProvider>,
  );
}

it('counts only actionable homework, ordered by priority then by deadline', () => {
  const list: Assignment[] = [
    { ...task, id: 1, mode: 'classwork' },
    { ...task, id: 2, status: 'submitted' },
    { ...task, id: 3, status: 'correct' },
    { ...task, id: 4, status: 'accepted', priority: true },
    task,
    { ...task, id: 6, status: 'returned', due: '2028-03-16' },
    { ...task, id: 7, status: 'incorrect', priority: true },
    { ...task, id: 8, due: '2028-03-13' },
    { ...task, id: 9, retired: true },
    { ...task, id: 10, lesson_id: null },
  ];
  expect(activeWorks(list).map((item) => item.id)).toEqual([7, 8, 6, 5]);
  expect(list.filter(isActiveWork)).toHaveLength(4);
});

it('distinguishes a current due date from an expired or already submitted deadline', () => {
  const day = '2028-03-16';
  expect(deadline(day, day, true)).toBe('Сдать сегодня');
  expect(deadline(day, day, false)).toBe('Срок сегодня');
  expect(deadline('2028-03-15', day, true)).toMatch(/^Срок прошёл · 15 мар/);
  expect(deadline('2027-03-15', day, false)).toMatch(/^До 15 мар.*2027/);
});

it.each(['correct', 'accepted'] as const)(
  'resumes the private reinforcement draft for %s work',
  (status) => {
    const work: Assignment = { ...task, status, priority: true, adaptation };
    renderList([work], {
      ...work,
      draft: { type: 'text', value: 'old draft' },
      adaptation: { ...adaptation, current: { ...step, draft: { type: 'choice', value: 1 } } },
    });
    expect(screen.getByText('В работе · 1')).toBeTruthy();
    expect(screen.getByText('Закрепление · шаг 2')).toBeTruthy();
    expect(screen.getByText(step.prompt)).toBeTruthy();
    expect(screen.queryByText(task.prompt)).toBeNull();
    expect(screen.getByText('Сохранено · morning')).toBeTruthy();
    expect(screen.queryByText(/old draft/)).toBeNull();
    for (const name of [/Продолжить/, 'У меня пять минут · главное задание'])
      expect(screen.getByRole('link', { name }).getAttribute('href')).toBe('#work/9/12');
  },
);

it.each([
  ['draft', 'В работе'],
  ['incorrect', 'Попробуйте ещё'],
  ['returned', 'На доработке'],
] as const)('uses the main draft for %s even if the previous step is still present', (status, label) => {
  const work = { ...task, status, adaptation };
  renderList([work], {
    ...work,
    draft: { type: 'text', value: 'main draft' },
    adaptation: { ...adaptation, current: { ...step, draft: { type: 'choice', value: 1 } } },
  });
  expect(screen.getByText(label)).toBeTruthy();
  expect(screen.getByText('Сохранено · main draft')).toBeTruthy();
  expect(screen.queryByText(/Закрепление|morning/)).toBeNull();
});

it('does not count an old reinforcement step while waiting for review', () => {
  expect(isActiveWork({ ...task, status: 'submitted', adaptation })).toBe(false);
});

it('keeps submitted and class assignments separate and offers words without a priority', async () => {
  const done: Assignment = { ...task, priority: true, status: 'accepted' };
  renderList([done, { ...task, id: 8, mode: 'classwork', prompt: 'Class exercise' }]);
  expect(screen.getByRole('link', { name: /пять минут/ }).getAttribute('href')).toBe('#quick');
  expect(screen.getByText('В работе · 0')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Сдано · 1', pressed: true })).toBeTruthy();
  expect(screen.getByText(task.prompt)).toBeTruthy();
  expect(screen.queryByText('Class exercise')).toBeNull();
  fireEvent.click(screen.getByText('В работе · 0'));
  expect(screen.getByText('Сейчас нет заданий, которые нужно сдать.')).toBeTruthy();
  expect(screen.queryByText(task.prompt)).toBeNull();
  fireEvent.click(screen.getByText('Сдано · 1'));
  expect(await screen.findByText('Принято')).toBeTruthy();
  expect(location.hash).toBe('#works/done');
  expect(screen.queryByText('Class exercise')).toBeNull();
  fireEvent.click(screen.getByText('Все'));
  expect((await screen.findByRole('link', { name: /Class exercise/ })).getAttribute('href')).toBe(
    '#lesson/9/12',
  );
  expect(location.hash).toBe('#works/all');
  fireEvent.click(screen.getByLabelText('Только домашние задания'));
  await waitFor(() => expect(screen.queryByText('Class exercise')).toBeNull());
  expect(location.hash).toBe('#works/homework');
  expect(screen.getByText(task.prompt)).toBeTruthy();
  history.back();
  expect(await screen.findByText('Class exercise')).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>('Только домашние задания').checked).toBe(false);
  history.forward();
  await waitFor(() =>
    expect(screen.getByLabelText<HTMLInputElement>('Только домашние задания').checked).toBe(true),
  );
});

it('lets the router confirm leaving unsaved independent practice exactly once', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  renderList([]);
  const practice = screen.getByRole('link', { name: 'Практика' });
  expect(practice.getAttribute('href')).toBe('#practice');
  fireEvent.click(practice);
  const answer = await screen.findByLabelText<HTMLInputElement>('Ваш ответ');
  expect(location.hash).toBe('#practice');
  expect(screen.getByRole('heading', { name: 'Самостоятельная практика', level: 1 })).toBeTruthy();
  expect(screen.queryByRole('group', { name: 'Подборка работ' })).toBeNull();
  expect(screen.queryByRole('link', { name: /пять минут/ })).toBeNull();
  expect(screen.getByRole('link', { name: 'Словарь' }).getAttribute('href')).toBe('#words');
  const back = screen.getByRole('link', { name: 'Мои работы' });
  fireEvent.change(answer, { target: { value: 'day' } });
  fireEvent.click(back);
  await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  expect(location.hash).toBe('#practice');
  expect(answer.isConnected && answer.value).toBe('day');
  fireEvent.click(back);
  await screen.findByText('Сейчас нет заданий, которые нужно сдать.');
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(location.hash).toBe('#works');
});

it('refreshes the shared header count, returned work and its private draft on the open tab', async () => {
  vi.useFakeTimers();
  const returned: Assignment = { ...task, status: 'returned' };
  let draft = 'first draft';
  const paths: string[] = [];
  vi.spyOn(api, 'GET').mockImplementation(async (path) => {
    paths.push(path);
    const response = new Response();
    if (path === '/api/v2/home') return { data: { unread: 0 }, response };
    if (path === '/api/v2/lessons') return { data: { items: [], next_cursor: null }, response };
    if (path === '/api/v2/students/{student_id}/assignments')
      return { data: { items: [returned], next_cursor: null }, response };
    if (path === '/api/v2/assignments/{assignment_id}')
      return { data: { ...returned, draft: { type: 'text', value: draft } }, response };
    throw Error(path);
  });
  renderList([{ ...task, status: 'submitted' }], undefined, true);
  const link = screen.getByRole('link', { name: 'Мои работы' });
  expect(link.textContent).not.toContain('1');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(29_999);
  });
  expect(paths).toHaveLength(0);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(101);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(link.textContent).toContain('1');
  expect(screen.getByText('На доработке')).toBeTruthy();
  expect(screen.getByText('Сохранено · first draft')).toBeTruthy();
  draft = 'second draft';
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_100);
  });
  expect(screen.getByText('Сохранено · second draft')).toBeTruthy();
  expect(paths.filter((path) => path === '/api/v2/students/{student_id}/assignments')).toHaveLength(2);
  expect(paths.filter((path) => path === '/api/v2/assignments/{assignment_id}')).toHaveLength(2);
  cleanup();
  const requests = paths.length;
  await vi.advanceTimersByTimeAsync(30_100);
  expect(paths).toHaveLength(requests);
});
