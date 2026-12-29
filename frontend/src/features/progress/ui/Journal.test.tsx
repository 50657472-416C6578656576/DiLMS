import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { Progress } from './Progress';
import type { Mistake } from './Warmup';

afterEach(cleanup);

const entry: Mistake = {
  id: 11,
  student_id: 3,
  version: 5,
  skill: 'Past Simple',
  category: 'grammar',
  created_at: '2031-02-14T20:00:00Z',
  manual_answer: 'I goed home.',
  correction: 'I went home.',
  material_id: 9,
  assignment_id: null,
  attempt_id: null,
  note: 'Личная заметка о глаголе',
  due: '2031-02-20',
  resolved: false,
};
function setup(items: Mistake[], role: Profile['role'] = 'teacher') {
  const user: Profile = {
    id: 4,
    name: 'Тест',
    role,
    timezone: 'UTC',
    student_id: role === 'student' ? 3 : null,
    version: 1,
  };
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0, staleTime: Infinity } } });
  const prefix = [1, user.id, user.role];
  const key = [...prefix, 'mistakes', 3];
  client.setQueryData(key, items);
  client.setQueryData([...prefix, 'report', 3, '2031-02'], { missing: true });
  client.setQueryData([...prefix, 'progress', 3, '2031-02'], {
    completed: 0,
    minutes: 0,
    missed: 0,
    finished: 0,
    homework: 0,
    correct: 0,
    attempts: 0,
    independent_correct: 0,
    assisted: 0,
    vocabulary_correct: 0,
    vocabulary_attempts: 0,
    average_score: null,
    comparisons: [],
  });
  client.setQueryData([...prefix, 'bookmarks', 3], { items: [], teacher_id: 4, next_cursor: null });
  const get = vi.spyOn(api, 'GET');
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Progress student_id={3} initialMonth="2031-02" />
      </Account.Provider>
    </QueryClientProvider>,
  );
  return { get, update: (items: Mistake[]) => client.setQueryData(key, items) };
}
it.each(['student', 'support'] as const)(
  'does not request or expose the private journal to %s',
  (role) => {
    const { get } = setup([entry], role);
    expect(get).not.toHaveBeenCalled();
    expect(screen.queryByText('Журнал ошибок')).toBeNull();
    expect(screen.queryByText(entry.note)).toBeNull();
  },
);

it('groups records by skill, showing the correction, source, date and status for this pupil only', () => {
  const { get } = setup([
    entry,
    { ...entry, id: 12, skill: 'past simple', manual_answer: 'I writed', note: '', resolved: true },
    { ...entry, id: 13, student_id: 2, manual_answer: 'Чужая ошибка' },
  ]);
  expect(get).not.toHaveBeenCalled();
  expect(screen.getByRole('heading', { name: 'Past Simple · 2' })).toBeTruthy();
  expect(screen.getByText('I goed home. → I went home.')).toBeTruthy();
  expect(screen.getByText(entry.note)).toBeTruthy();
  expect(screen.getAllByText(/Грамматика · С урока · .*14 февраля/)).toHaveLength(2);
  expect(screen.getByText(/Повторить 20 февраля/)).toBeTruthy();
  expect(screen.getByText('✓ Закрепили')).toBeTruthy();
  expect(screen.queryByText(/Чужая ошибка/)).toBeNull();
});

it('loads the chronological attempts only on demand and links to the source and recent warmups', async () => {
  const { get } = setup([
    {
      ...entry,
      assignment_id: 29,
      attempt_id: 47,
      manual_answer: null,
      recent_warmups: [{ lesson_id: 81, block_id: 5, start: '2031-02-19T13:00:00Z' }],
    },
  ]);
  expect(get).not.toHaveBeenCalled();
  const first = {
    id: 47,
    number: 1,
    step: 0,
    question: { kind: 'choice', prompt: 'I … to school.', options: [{ id: 7, text: 'goed' }] },
    answer: { type: 'choice', value: 7 },
    correct: false,
    assisted: true,
    submitted_at: entry.created_at,
    assets: [],
    feedback: [{ id: 1, kind: 'comment', body: 'Запомни форму', version: 1 }],
    grade: null,
  };
  const second = {
    ...first,
    id: 48,
    step: 1,
    correct: true,
    assisted: false,
    question: { kind: 'gap', prompt: 'We … home.', options: [] },
    answer: { type: 'text', value: 'went' },
    feedback: [],
  };
  get.mockImplementation(async (url) => ({
    response: new Response(),
    data:
      url === '/api/v2/assignments/{assignment_id}/attempts'
        ? { items: [second, first], next_cursor: null }
        : { id: 29, lesson_id: 57, block_id: 21, retired: false },
  }));
  fireEvent.click(screen.getByText('История ответов'));
  await screen.findByText('goed');
  expect(screen.getByText('Комментарий · Запомни форму')).toBeTruthy();
  expect(screen.getByText(/Исходная ошибка/)).toBeTruthy();
  expect(screen.getByText('с ошибкой · с подсказкой')).toBeTruthy();
  expect(screen.getByText('верно · самостоятельно')).toBeTruthy();
  expect(screen.getByText(/Закрепление · Шаг 1/)).toBeTruthy();
  expect(
    screen.getByText('goed').compareDocumentPosition(screen.getByText('went')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.getByRole('link', { name: 'К домашней работе' }).getAttribute('href')).toBe(
    '#work/57/21',
  );
  expect(screen.getByRole('link', { name: /Разминка ·/ }).getAttribute('href')).toBe('#lesson/81/5');
  expect(get).toHaveBeenCalledTimes(2);
  expect(get).toHaveBeenCalledWith(
    '/api/v2/assignments/{assignment_id}/attempts',
    expect.objectContaining({ params: { path: { assignment_id: 29 }, query: {} } }),
  );
});

it('holds a conflicted custom category draft until the teacher explicitly reloads the record', async () => {
  const { update } = setup([{ ...entry, category: 'Регистры' }]);
  const patch = vi.spyOn(api, 'PATCH');
  fireEvent.click(screen.getByRole('button', { name: 'Изменить запись' }));
  expect(screen.getByDisplayValue('Регистры')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Личная заметка'), { target: { value: 'Мой черновик' } });
  update([{ ...entry, version: 6, note: 'Новая запись' }]);
  await screen.findByText('Данные изменились');
  expect(screen.getByDisplayValue('Мой черновик')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить запись' }));
  expect(patch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Загрузить с сервера' }));
  expect(screen.getByDisplayValue('Новая запись')).toBeTruthy();
  expect(screen.getByDisplayValue('Грамматика')).toBeTruthy();
});

it('shows how the empty journal fills and hides cached rows after access is denied', async () => {
  const { get, update } = setup([]);
  expect(screen.getByText(/Здесь появятся ошибки/)).toBeTruthy();
  update([entry]);
  await screen.findByText(entry.note);
  get.mockRejectedValueOnce(new RequestError(403, 'denied', 'Нет доступа к журналу.'));
  fireEvent.click(screen.getByRole('button', { name: 'Обновить журнал ошибок' }));
  await screen.findByText('Нет доступа к журналу.');
  expect(screen.queryByText(entry.note)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Записать устную ошибку' })).toBeNull();
});
