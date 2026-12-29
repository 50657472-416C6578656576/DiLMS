import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError, type Read } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { Progress } from './Progress';
import type { RenderGrade } from './PupilProgress';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const user: Profile = {
  id: 8,
  name: 'Ученик',
  role: 'student',
  timezone: 'Asia/Almaty',
  student_id: 3,
  version: 1,
};
const month = '2031-02';
const teacher: Profile = { ...user, id: 7, role: 'teacher', student_id: null, timezone: 'UTC' };
const summary: Read<'/api/v2/students/{student_id}/progress'> = {
  month,
  planned: 3,
  cancelled: 1,
  completed: 2,
  missed: 1,
  minutes: 115,
  homework: 4,
  finished: 3,
  homework_pending: 0,
  homework_submitted: 1,
  homework_revision: 0,
  attempts: 6,
  checked: 5,
  correct: 3,
  assisted: 1,
  independent_correct: 2,
  average_score: 82.5,
  vocabulary_attempts: 9,
  vocabulary_correct: 7,
  vocabulary_choices: 5,
  vocabulary_recognized: 4,
  vocabulary_written: 4,
  vocabulary_produced: 3,
  skills: [
    {
      skill: 'Past Simple',
      attempts: 4,
      correct: 2,
      assisted: 1,
      previous_attempts: 2,
      previous_correct: 1,
    },
  ],
  comparisons: [
    { skill: 'Past Simple', before_id: 1, after_id: 4, before_correct: false, after_correct: true },
  ],
};
const report = { id: 1, version: 2, published: true, month, text: 'Успехи февраля' };
const attemptsPath = '/api/v2/students/{student_id}/progress/attempts';
type Submission = Read<typeof attemptsPath>['items'][number];

function answer(id: number, overrides: Partial<Submission> = {}): Submission {
  return {
    id,
    assignment_id: 10 + id,
    skill: 'Past Simple',
    prompt: 'Вопрос ' + id,
    options: [],
    answer: { type: 'text', value: 'Ответ ' + id },
    correct: true,
    assisted: false,
    number: 1,
    submitted_at: '2031-02-0' + id + 'T20:00:00Z',
    mode: 'homework',
    can_grade: false,
    assets: [],
    ...overrides,
  };
}

function setup({
  result = report,
  data = summary,
  profile = user,
  pupilTimezone,
  initialMonth = month,
  renderGrade,
}: {
  result?: typeof report;
  data?: typeof summary;
  profile?: Profile;
  pupilTimezone?: string;
  initialMonth?: string;
  renderGrade?: RenderGrade;
} = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0, staleTime: Infinity } } });
  const prefix = [1, profile.id, profile.role];
  client.setQueryData([...prefix, 'bookmarks', 3], { items: [], teacher_id: 7, next_cursor: null });
  client.setQueryData([...prefix, 'progress', 3, month], data);
  client.setQueryData([...prefix, 'report', 3, month], result);
  client.setQueryData([...prefix, 'mistakes', 3], []);
  const get = vi.spyOn(api, 'GET');
  const page = (period: string) => (
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user: profile, generation: 1 }}>
        <Progress
          student_id={3}
          initialMonth={period}
          pupilTimezone={pupilTimezone}
          renderGrade={renderGrade}
        />
      </Account.Provider>
    </QueryClientProvider>
  );
  const { rerender } = render(page(initialMonth));
  return {
    get,
    updateAnswers: (items: Submission[]) =>
      client.setQueryData([...prefix, 'progress-attempts', 3, month], items),
    changeMonth: (period: string) => {
      client.setQueryData([...prefix, 'progress', 3, period], { ...data, month: period });
      client.setQueryData([...prefix, 'report', 3, period], { missing: true });
      rerender(page(period));
    },
  };
}

it('shows the published outline before monthly results, timezone, navigation and skill trend', () => {
  const { get } = setup({
    result: {
      ...report,
      text: 'Достижения\nУмею читать\n\nРекомендации\nЧитать вслух\n\nЦели на следующий месяц\nПрочитать книгу',
    },
  });
  expect(screen.getByText(/Сколько первых ответов без подсказки/)).toBeTruthy();
  expect(get).not.toHaveBeenCalled();
  expect(screen.getByText('Время ученика · Almaty')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Мои работы' }).getAttribute('href')).toBe('#works');
  expect(screen.getByRole('link', { name: 'Предыдущий месяц' }).getAttribute('href')).toBe(
    '#progress/3/2031-01',
  );
  expect(screen.getByRole('link', { name: 'Следующий месяц' }).getAttribute('href')).toBe(
    '#progress/3/2031-03',
  );
  const published = screen.getByRole('region', { name: 'Отчёт за месяц' });
  expect(within(published).getByRole('heading', { name: 'Достижения' })).toBeTruthy();
  expect(within(published).getByText('Читать вслух')).toBeTruthy();
  expect(within(published).getByText('Прочитать книгу')).toBeTruthy();
  expect(
    published.compareDocumentPosition(screen.getByText('Итоги месяца')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.getByText('1 ч 55 мин')).toBeTruthy();
  expect(screen.getByText('Посещаемость · 67%')).toBeTruthy();
  expect(screen.getByText('Завершено · 3 из 4')).toBeTruthy();
  expect(screen.getByText('7 из 9')).toBeTruthy();
  expect(screen.getByText('Выбор · 4 из 5')).toBeTruthy();
  expect(screen.getByText('Ввод · 3 из 4')).toBeTruthy();
  expect(screen.getByText('3 из 5')).toBeTruthy();
  expect(screen.getByText('В плане · 3')).toBeTruthy();
  expect(screen.getByText('Отменено · 1')).toBeTruthy();
  expect(screen.getByText('На проверке · 1')).toBeTruthy();
  expect(screen.getByText('82,5')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'К заданиям' }).getAttribute('href')).toBe('#works/homework');
  expect(screen.getByRole('link', { name: 'К словам' }).getAttribute('href')).toBe('#words');
  const trend = within(screen.getByRole('table'));
  expect(trend.getByRole('columnheader', { name: /январь 2031/ })).toBeTruthy();
  expect(trend.getByRole('columnheader', { name: /февраль 2031/ })).toBeTruthy();
  expect(trend.getByText('1 из 2')).toBeTruthy();
  expect(trend.getByText('2 из 4')).toBeTruthy();
  expect(screen.getByText('Раньше — с ошибкой. Позже — верно.')).toBeTruthy();
});

it.each([
  { ...user, student_id: 8 },
  { ...user, role: 'support' as const, student_id: null },
])('does not read or show cached results to another pupil or support ($role)', (profile) => {
  const { get } = setup({ profile });
  expect(get).not.toHaveBeenCalled();
  expect(screen.getByText('Прогресс недоступен.')).toBeTruthy();
  expect(screen.queryByText(report.text)).toBeNull();
  expect(screen.queryByText('Итоги месяца')).toBeNull();
});

it.each([
  { ...report, published: false },
  { ...report, month: '2031-01' },
])('hides drafts and mismatched months ($published, $month)', (result) => {
  setup({ result });
  expect(screen.queryByText(result.text)).toBeNull();
  expect(screen.getByText('Отчёт пока не опубликован.')).toBeTruthy();
});

it('hides an unconfirmed cached report, retries independently, then removes a withdrawn publication', async () => {
  const { get } = setup();
  let state = 0;
  get.mockImplementation(async (path) => {
    if (path === '/api/v2/students/{student_id}/progress')
      return { data: summary, response: new Response() };
    if (state++ === 0) throw new RequestError(503, 'offline', 'Нет связи');
    if (state === 2) return { data: { ...report, text: 'Новый отчёт' }, response: new Response() };
    throw new RequestError(404, 'missing', 'Отозвано');
  });
  const reload = screen.getByRole('button', { name: 'Обновить отчёт и итоги месяца' });
  expect(screen.getByText(report.text)).toBeTruthy();
  fireEvent.click(reload);
  await screen.findByText('Нет связи');
  expect(screen.queryByText(report.text)).toBeNull();
  expect(screen.getByText('Посещаемость · 67%')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Повторить запрос' }));
  await screen.findByText('Новый отчёт');
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(reload);
  await screen.findByText('Отчёт пока не опубликован.');
  expect(screen.queryByText('Новый отчёт')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps an empty month legible without invented percentages, comparisons or answer requests', () => {
  const { get } = setup({
    data: {
      ...summary,
      completed: 0,
      missed: 0,
      minutes: 0,
      attempts: 0,
      checked: 0,
      correct: 0,
      assisted: 0,
      independent_correct: 0,
      average_score: null,
      vocabulary_attempts: 0,
      vocabulary_correct: 0,
      vocabulary_choices: 0,
      vocabulary_recognized: 0,
      vocabulary_written: 0,
      vocabulary_produced: 0,
      homework: 0,
      homework_submitted: 0,
      finished: 0,
      skills: [],
      comparisons: [],
    },
  });
  expect(screen.getByText('Посещаемость · —')).toBeTruthy();
  expect(screen.getByText('Заданий пока нет')).toBeTruthy();
  expect(screen.getByText('Выбор · —')).toBeTruthy();
  expect(screen.getByText('Ввод · —')).toBeTruthy();
  expect(screen.getByText('Оценок пока нет')).toBeTruthy();
  expect(screen.getByText(/Для сравнения нужны первые ответы/)).toBeTruthy();
  expect(screen.queryByText('Посмотреть ответы за месяц')).toBeNull();
  expect(get).not.toHaveBeenCalled();
});

it('does not count manual reviews as failed automatic checks even when all answers need a teacher', () => {
  setup({ data: { ...summary, checked: 0, correct: 0, independent_correct: 0 } });
  expect(screen.queryByText('0 из 6')).toBeNull();
  expect(screen.getByText('По автопроверке').previousElementSibling?.textContent).toBe('—');
});

it('falls back to the full attempt count for an older response without checked', () => {
  const data = { ...summary };
  Reflect.deleteProperty(data, 'checked');
  setup({ data });
  expect(screen.getByText('3 из 6')).toBeTruthy();
});

it('uses the pupil month at midnight for the teacher, with shortcuts to the report and journal', () => {
  vi.setSystemTime(new Date('2031-01-31T23:15:00Z'));
  const { get } = setup({
    profile: teacher,
    pupilTimezone: user.timezone,
    initialMonth: '',
    data: { ...summary, homework: 9, homework_pending: 2, homework_revision: 3 },
  });
  expect(get).not.toHaveBeenCalled();
  expect(screen.getByLabelText<HTMLInputElement>('Месяц').value).toBe(month);
  expect(screen.getByText('Время ученика · Almaty')).toBeTruthy();
  expect(screen.getByText('1 ч 55 мин')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Навыки и темы' })).toBeTruthy();
  expect(screen.getByText('В работе · 2')).toBeTruthy();
  expect(screen.getByText('На доработке · 3')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'К заданиям' }).getAttribute('href')).toBe(
    '#works/3/homework',
  );
  expect(screen.getByRole('link', { name: 'К словам' }).getAttribute('href')).toBe('#words/3');
  fireEvent.click(screen.getByRole('button', { name: 'К отчёту' }));
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Отчёт за месяц' }));
  expect(screen.getByLabelText('Комментарий к результатам')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'К журналу' }));
  expect(document.activeElement?.contains(screen.getByRole('heading', { name: 'Журнал ошибок' }))).toBe(
    true,
  );
});

it('shows only one grade editor, guards switching and closing, and pins the selection on refresh', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const { get, updateAnswers } = setup({
    profile: teacher,
    pupilTimezone: user.timezone,
    renderGrade: (item, dirty) => (
      <input aria-label={'Оценка ' + item.id} defaultValue="" onChange={() => dirty(true)} />
    ),
  });
  const items = [answer(2, { can_grade: true }), answer(1, { can_grade: true })];
  get.mockResolvedValueOnce({ data: { items, next_cursor: null }, response: new Response() });
  const toggle = screen.getByText('Посмотреть ответы за месяц');
  fireEvent.click(toggle);
  const choose = await screen.findByLabelText<HTMLSelectElement>('Работа для оценки');
  expect(choose.options[0]?.textContent).toContain('3 февраля');
  expect(screen.getByLabelText('Первая работа')).toBeTruthy();
  expect(screen.getByLabelText('Вторая работа')).toBeTruthy();
  expect(screen.getAllByLabelText(/^Оценка /)).toHaveLength(1);
  const grade = screen.getByLabelText<HTMLInputElement>('Оценка 2');
  fireEvent.change(grade, { target: { value: '81' } });
  updateAnswers([answer(3), ...items]);
  await screen.findByText('Вопрос 3');
  expect(choose.value).toBe('2');
  fireEvent.change(choose, { target: { value: '1' } });
  expect(choose.value).toBe('2');
  fireEvent.click(toggle);
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByLabelText<HTMLInputElement>('Оценка 2').value).toBe('81');
  confirm.mockReturnValue(true);
  fireEvent.change(choose, { target: { value: '1' } });
  expect(screen.queryByLabelText('Оценка 2')).toBeNull();
  const next = screen.getByLabelText<HTMLInputElement>('Оценка 1');
  expect(next.value).toBe('');
  fireEvent.change(next, { target: { value: '87' } });
  fireEvent.click(toggle);
  expect(confirm).toHaveBeenCalledTimes(4);
  expect(screen.queryByLabelText('Работа для оценки')).toBeNull();
});

it('never mounts the grade editor for a pupil even when the caller provides a slot', async () => {
  const renderGrade = vi.fn(() => <button>Оценить</button>);
  const { get } = setup({ renderGrade, pupilTimezone: 'UTC' });
  get.mockResolvedValueOnce({
    data: { items: [answer(1)], next_cursor: null },
    response: new Response(),
  });
  fireEvent.click(screen.getByText('Посмотреть ответы за месяц'));
  await screen.findByText('Ответ 1');
  expect(renderGrade).not.toHaveBeenCalled();
  expect(screen.getByText('Время ученика · Almaty')).toBeTruthy();
});

it('loads pages on demand, compares first and latest answers from different assignments, and switches skills', async () => {
  const { get } = setup();
  get
    .mockResolvedValueOnce({
      data: {
        items: [
          answer(6, {
            skill: 'Speaking',
            mode: 'classwork',
            answer: { type: 'voice', value: 'audio' },
            assets: [{ id: 51, mime: 'audio/webm', filename: 'speech.webm' }],
            correct: null,
            grade: { score: 0, is_test: true, version: 1 },
          }),
          answer(5, { skill: 'Speaking' }),
          answer(4),
        ],
        next_cursor: 'more',
      },
      response: new Response(),
    })
    .mockResolvedValueOnce({
      data: {
        items: [
          answer(3, { assignment_id: 11, number: 2, prompt: 'Вопрос 1', assisted: true }),
          answer(2, {
            correct: false,
            answer: { type: 'text', value: '' },
            assets: [{ id: 52, mime: 'application/pdf', filename: 'essay.pdf' }],
          }),
          answer(1, {
            correct: false,
            answer: { type: 'choice', value: 7 },
            options: [{ id: 7, text: 'goed' }],
          }),
        ],
        next_cursor: null,
      },
      response: new Response(),
    });
  expect(get).not.toHaveBeenCalled();
  const toggle = screen.getByRole('button', { name: 'Посмотреть ответы за месяц' });
  fireEvent.click(toggle);
  const skills = await screen.findByLabelText('Навык для сравнения');
  expect(get).toHaveBeenCalledTimes(2);
  expect(get).toHaveBeenLastCalledWith(attemptsPath, {
    signal: expect.any(AbortSignal),
    params: { path: { student_id: 3 }, query: { month, cursor: 'more' } },
  });
  const works = within(screen.getByRole('region', { name: 'Работы за месяц' }));
  expect(works.getByText('Тест · 0 из 100')).toBeTruthy();
  expect(works.getByRole('link', { name: 'speech.webm' }).getAttribute('href')).toBe(
    '/api/v2/assets/51',
  );
  expect(screen.getByText(/Задания с ошибками по темам за месяц · Past Simple \(2\)/)).toBeTruthy();
  fireEvent.change(skills, { target: { value: 'Past Simple' } });
  const first = screen.getByLabelText<HTMLSelectElement>('Первая работа');
  const second = screen.getByLabelText<HTMLSelectElement>('Вторая работа');
  expect(first.value).toBe('1');
  expect(second.value).toBe('4');
  expect(screen.getByText('goed')).toBeTruthy();
  expect(screen.getByText('Ответ 3')).toBeTruthy();
  expect(screen.getByText(/Последний ответ · /)).toBeTruthy();
  fireEvent.change(first, { target: { value: '4' } });
  expect([...second.options].map((option) => option.value)).toEqual(['1', '2']);
  expect(second.value).toBe('2');
  expect(screen.getByText('Ответ во вложениях')).toBeTruthy();
  fireEvent.change(works.getByLabelText('Отправленный ответ'), { target: { value: '2' } });
  expect(works.getByRole('link', { name: 'essay.pdf' })).toBeTruthy();
  expect(works.queryByText('Голосовой ответ')).toBeNull();
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByLabelText('Отправленный ответ')).toBeNull();
  expect(screen.getByText('Раньше — с ошибкой. Позже — верно.')).toBeTruthy();
});

it('retries a failed history, resets it on a month change and requests only the new period', async () => {
  const { get, changeMonth } = setup();
  get
    .mockRejectedValueOnce(new RequestError(503, 'offline', 'Нет истории'))
    .mockResolvedValueOnce({ response: new Response(), data: { items: [answer(1)], next_cursor: null } })
    .mockResolvedValueOnce({ response: new Response(), data: { items: [], next_cursor: null } });
  fireEvent.click(screen.getByText('Посмотреть ответы за месяц'));
  await screen.findByText('Нет истории');
  fireEvent.click(screen.getByText('Повторить запрос'));
  await screen.findByText('Ответ 1');
  expect(screen.queryByRole('alert')).toBeNull();
  changeMonth('2031-03');
  expect(screen.queryByText('Ответ 1')).toBeNull();
  expect(screen.queryByText(report.text)).toBeNull();
  fireEvent.click(screen.getByText('Посмотреть ответы за месяц'));
  await screen.findByText('Нет отправленных ответов за месяц.');
  expect(get).toHaveBeenLastCalledWith(attemptsPath, {
    signal: expect.any(AbortSignal),
    params: { path: { student_id: 3 }, query: { month: '2031-03' } },
  });
});
