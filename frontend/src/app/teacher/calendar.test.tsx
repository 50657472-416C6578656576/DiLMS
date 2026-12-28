import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Account, type Profile } from '../../shared/api/queries';
import { api, RequestError } from '../../shared/api/client';
import { Program } from '../../features/planning';
import { useRoute } from '../route';
import Calendar from '../Calendar';
import { StudentPage } from './Students';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

const zone = 'Europe/Moscow';
const people = [
  { id: 8, name: 'Алиса', timezone: 'UTC', call_url: '' },
  { id: 9, name: 'Борис', timezone: 'UTC', call_url: '' },
];
const lessons = [
  ...Array.from({ length: 5 }, (_, i) => ({
    id: i + 1,
    student_id: 8,
    title: 'Встреча ' + (i + 1),
    duration: 30,
    status: i === 4 ? 'cancelled' : 'planned',
    start: new Date(Date.parse('2031-02-04T22:00:00Z') + i * 3600000).toISOString(),
  })),
  {
    id: 7,
    student_id: 8,
    title: 'Прошедший урок',
    duration: 60,
    status: 'completed',
    start: '2031-02-01T10:00:00Z',
  },
];

function show(node: ReactNode, role: 'teacher' | 'student' = 'teacher') {
  const user: Profile = {
    id: 7,
    role,
    name: 'Тест',
    timezone: zone,
    student_id: role === 'student' ? 8 : null,
    version: 1,
  };
  const scope = [2, user.id, role];
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  client.setQueryData([...scope, 'students', false], role === 'teacher' ? people : []);
  for (const id of [0, 8, 9]) {
    client.setQueryData([...scope, 'lessons', id, zone, '2031-02'], lessons);
    client.setQueryData([...scope, 'plans', id], []);
  }
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 2 }}>{node}</Account.Provider>
    </QueryClientProvider>,
  );
  return client;
}

it('keeps the selected day and pupil through creation and protects an unconfirmed series preview', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValueOnce({ data: { confirmed: 'checked-dates' }, response: new Response() })
    .mockResolvedValueOnce({ data: {}, response: new Response() });
  history.replaceState(null, '', '/#calendar/8/0/2031-02');
  const client = show(<Calendar studentId={8} month="2031-02" />);
  const refreshed = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  expect(screen.queryByLabelText(/Дата и время/)).toBeNull();
  const day = screen.getByRole('button', { name: '6 февраля, занятий 0' });
  fireEvent.click(day);
  fireEvent.click(screen.getByRole('button', { name: 'Новое занятие' }));
  const single = within(screen.getByRole('dialog', { name: 'Новое занятие' }));
  expect(single.getByLabelText<HTMLInputElement>(/Дата и время/).value).toBe('2031-02-06T10:00');
  fireEvent.click(single.getByRole('button', { name: 'Закрыть' }));
  expect(day.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'План на месяц' }));
  const series = within(screen.getByRole('dialog', { name: 'План на месяц' }));
  expect(series.getByLabelText<HTMLSelectElement>('Ученик').value).toBe('8');
  expect(series.getByLabelText<HTMLInputElement>(/Дата и время/).value).toBe('2031-02-06T10:00');
  fireEvent.click(series.getByRole('button', { name: 'Проверить даты' }));
  const submit = await series.findByRole('button', { name: 'Подтвердить серию' });
  expect(refreshed).not.toHaveBeenCalled();
  fireEvent.click(series.getByRole('button', { name: 'Закрыть' }));
  fireEvent.click(screen.getByRole('button', { name: 'Продолжить редактирование' }));
  fireEvent.click(submit);
  const link = await screen.findByRole('link', { name: 'Открыть в календаре' });
  expect(link.getAttribute('href')).toBe('#calendar/8/0/2031-02');
  expect(screen.getByRole('status').textContent).toContain('Создано занятий · 8');
  expect(post).toHaveBeenLastCalledWith(
    '/api/v2/lesson-series',
    expect.objectContaining({
      body: expect.objectContaining({ student_id: 8, confirmed: 'checked-dates' }),
    }),
  );
  expect(refreshed).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(location.hash).toBe('#calendar/8/0/2031-02');
  expect(day.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByLabelText<HTMLSelectElement>('По ученику').value).toBe('8');
  fireEvent.click(link);
  expect(day.getAttribute('aria-pressed')).toBe('false');
  expect(screen.getByRole('heading', { name: 'Занятия за месяц' })).toBeTruthy();
});

it('plans and copies the selected month from the second pupil card without discarding its local state', async () => {
  history.replaceState(null, '', '/#student/9/2031-02');
  const card = {
    ...people[1],
    archived: false,
    linked: true,
    notes: { value: '' },
    continuation: { value: '' },
    revision: { value: '' },
  };
  const items = [
    { ...lessons[0], student_id: 9, published: false, version: 1, title: 'В феврале' },
    {
      ...lessons[1],
      student_id: 9,
      published: false,
      version: 1,
      start: '2031-02-28T22:00:00Z',
      title: 'В марте',
    },
  ];
  let offline = false;
  const failure = new RequestError(503, 'offline', 'Нет связи');
  vi.spyOn(api, 'GET').mockImplementation(async (path) => {
    if (offline) throw failure;
    if (path === '/api/v2/students/{student_id}') return { data: card, response: new Response() };
    const rows =
      path === '/api/v2/students'
        ? people
        : path === '/api/v2/students/{student_id}/lessons'
          ? items
          : [];
    return { data: { items: rows, next_cursor: null }, response: new Response() };
  });
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValueOnce({ data: { confirmed: 'checked-copy', goal: null }, response: new Response() })
    .mockImplementationOnce(async () => {
      offline = true;
      throw failure;
    })
    .mockResolvedValueOnce({ data: {}, response: new Response() });
  show(
    <StudentPage id={9} month="2031-02">
      <Program studentId={9} initialMonth="2031-02" />
    </StudentPage>,
  );
  const copy = await screen.findByRole('button', { name: 'Копировать программу' });
  const goal = screen.getByLabelText<HTMLTextAreaElement>('Цель месяца');
  fireEvent.change(goal, { target: { value: 'Сохранить этот черновик' } });
  fireEvent.click(screen.getByRole('button', { name: 'Все занятия' }));
  fireEvent.click(screen.getByRole('button', { name: 'Изменить занятие · В феврале' }));
  const editor = within(screen.getByRole('dialog', { name: 'Настройки занятия' }));
  expect(editor.getByRole('heading', { name: 'В феврале' })).toBeTruthy();
  fireEvent.click(editor.getByRole('button', { name: 'Закрыть' }));
  for (const name of ['Новое занятие', 'План на месяц']) {
    fireEvent.click(screen.getByRole('button', { name }));
    const panel = within(screen.getByRole('dialog', { name }));
    expect(panel.getByLabelText<HTMLSelectElement>('Ученик').value).toBe('9');
    expect(panel.getByLabelText<HTMLInputElement>(/Дата и время/).value).toBe('2031-02-01T10:00');
    if (name === 'План на месяц') expect(panel.getByText(/под расписанием ученика/)).toBeTruthy();
    fireEvent.click(panel.getByRole('button', { name: 'Закрыть' }));
  }
  fireEvent.click(copy);
  const panel = within(screen.getByRole('dialog', { name: 'Копировать программу' }));
  expect(panel.queryByRole('checkbox', { name: /В марте/ })).toBeNull();
  expect(panel.getByLabelText<HTMLSelectElement>('Кому').value).toBe('9');
  fireEvent.change(panel.getByLabelText('Кому'), { target: { value: '8' } });
  fireEvent.change(panel.getByLabelText('На какой месяц'), { target: { value: '2031-04' } });
  expect(panel.getByLabelText<HTMLInputElement>(/Время новой встречи/).value).toBe('2031-04-05T01:00');
  fireEvent.click(panel.getByRole('button', { name: 'Проверить копию' }));
  const submit = await panel.findByRole('button', { name: 'Скопировать' });
  fireEvent.click(panel.getByRole('button', { name: 'Закрыть' }));
  fireEvent.click(screen.getByRole('button', { name: 'Продолжить редактирование' }));
  fireEvent.click(submit);
  const retry = await screen.findByRole('button', { name: 'Повторить отправку' });
  expect(panel.getByLabelText<HTMLSelectElement>('Кому').value).toBe('8');
  offline = false;
  fireEvent.click(retry);
  const link = await screen.findByRole('link', { name: 'Открыть календарь · Алиса' });
  expect(post.mock.calls[1]).toEqual(post.mock.calls[2]);
  expect(link.getAttribute('href')).toBe('#calendar/8/0/2031-04');
  expect(post).toHaveBeenLastCalledWith(
    '/api/v2/program-copies',
    expect.objectContaining({
      body: {
        source_student_id: 9,
        student_id: 8,
        timezone: zone,
        confirmed: 'checked-copy',
        dates: [
          {
            lesson_id: 1,
            start: '2031-04-05T01:00:00+03:00',
            duration: 30,
            block_ids: [],
            include_outline: false,
          },
        ],
      },
    }),
  );
  expect(location.hash).toBe('#student/9/2031-02');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Все занятия' })).toBeTruthy();
  expect(goal.isConnected && goal.value).toBe('Сохранить этот черновик');
});

it('opens the requested series for a selected pupil and filters a busy or empty day in teacher time', () => {
  show(<Calendar studentId={8} action="series" month="2031-02" />);
  const panel = within(screen.getByRole('region', { name: 'Запланировать' }));
  const date = panel.getByLabelText<HTMLInputElement>(/Дата и время/);
  expect(panel.getByRole<HTMLSelectElement>('combobox', { name: 'Ученик' }).value).toBe('8');
  expect(panel.getByRole('button', { name: 'Серия' }).getAttribute('aria-pressed')).toBe('true');
  expect(document.activeElement).toBe(date);
  expect(date.value).toBe('2031-02-01T10:00');
  fireEvent.change(date, { target: { value: '2031-02-01T14:40' } });
  const agenda = within(screen.getByRole('region', { name: 'Список занятий' }));
  expect(agenda.getAllByRole('link')).toHaveLength(6);
  const busy = screen.getByRole('button', { name: '5 февраля, занятий 4' });
  fireEvent.click(busy);
  expect(busy.getAttribute('aria-pressed')).toBe('true');
  expect(date.value).toBe('2031-02-05T14:40');
  expect(agenda.getAllByRole('link')).toHaveLength(5);
  expect(agenda.queryByRole('link', { name: 'Прошедший урок' })).toBeNull();
  expect(agenda.getByText(/Отменено/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '6 февраля, занятий 0' }));
  expect(agenda.queryAllByRole('link')).toHaveLength(0);
  expect(agenda.getByText(/На этот день занятий нет/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Весь месяц' }));
  expect(agenda.getAllByRole('link')).toHaveLength(6);
});

it('opens the single lesson form at pupil selection and protects a draft when changing modes', () => {
  show(<Calendar studentId={0} action="new" month="2031-02" />);
  const panel = within(screen.getByRole('region', { name: 'Запланировать' }));
  expect(document.activeElement).toBe(panel.getByRole('combobox', { name: 'Ученик' }));
  const title = panel.getByRole<HTMLInputElement>('textbox', { name: 'Тема' });
  fireEvent.change(title, { target: { value: 'Несохранённая тема' } });
  fireEvent.click(panel.getByRole('button', { name: 'Серия' }));
  fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
  expect(title.isConnected && title.value).toBe('Несохранённая тема');
});

it('retries the unchanged lesson with the same key but sends a new date and key after a grid pick', async () => {
  const post = vi.spyOn(api, 'POST').mockRejectedValue(new Error('offline'));
  const request = (index: number): { headers: unknown; body: unknown } | undefined =>
    post.mock.calls[index]?.[1];
  const client = show(<Calendar studentId={8} action="new" month="2031-02" />);
  vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const panel = within(screen.getByRole('region', { name: 'Запланировать' }));
  const title = panel.getByLabelText<HTMLInputElement>('Тема');
  fireEvent.change(title, { target: { value: 'Станция' } });
  fireEvent.change(panel.getByLabelText('Минуты'), { target: { value: '45' } });
  fireEvent.change(panel.getByLabelText(/Дата и время/), { target: { value: '2031-02-05T14:40' } });
  fireEvent.click(panel.getByRole('button', { name: 'Добавить урок' }));
  fireEvent.click(await panel.findByRole('button', { name: 'Повторить отправку' }));
  await panel.findByRole('button', { name: 'Повторить отправку' });
  const first = request(0);
  expect(first?.headers).toEqual({ 'Idempotency-Key': expect.any(String) });
  expect(first?.body).toMatchObject({ start: '2031-02-05T14:40:00+03:00' });
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);

  fireEvent.click(screen.getByRole('button', { name: '6 февраля, занятий 0' }));
  expect(panel.queryByRole('button', { name: 'Повторить отправку' })).toBeNull();
  expect(title.isConnected && title.value).toBe('Станция');
  fireEvent.click(panel.getByRole('button', { name: 'Добавить урок' }));
  await panel.findByRole('button', { name: 'Повторить отправку' });
  const changed = request(2);
  expect(changed?.headers).not.toEqual(first?.headers);
  expect(changed?.body).toMatchObject({
    start: '2031-02-06T14:40:00+03:00',
    duration: 45,
    title: 'Станция',
    student_id: 8,
  });
});

it.each(['failure', 'conflict', 'success'])(
  'keeps the submitted lesson and its result on a delayed %s despite a mode or day change',
  async (outcome) => {
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const lesson = { id: 41, start: '2031-02-01T10:00:00+03:00' };
    const post = vi
      .spyOn(api, 'POST')
      .mockImplementationOnce(async () => {
        await waiting;
        if (outcome === 'failure') throw new Error('offline');
        if (outcome === 'conflict')
          throw new RequestError(409, 'lesson.overlap', 'Пересечение в расписании');
        return { data: lesson, response: new Response() };
      })
      .mockResolvedValueOnce({ data: lesson, response: new Response() });
    const client = show(<Calendar studentId={8} action="new" month="2031-02" />);
    vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
    const panel = within(screen.getByRole('dialog', { name: 'Новое занятие' }));
    const title = panel.getByLabelText<HTMLInputElement>('Тема');
    fireEvent.change(title, { target: { value: 'Парк' } });
    fireEvent.click(panel.getByRole('button', { name: 'Добавить урок' }));
    expect(post).toHaveBeenCalledOnce();
    const mode = panel.getByRole('button', { name: 'Серия' });
    expect(mode.matches(':disabled')).toBe(true);
    fireEvent.click(mode);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '6 февраля, занятий 0' }));
    expect(panel.getByLabelText<HTMLInputElement>(/Дата и время/).value).toBe('2031-02-01T10:00');
    release();
    if (outcome !== 'success') {
      const error = await panel.findByRole('alert');
      expect(title.isConnected && title.value).toBe('Парк');
      expect(mode.matches(':disabled')).toBe(false);
      if (outcome === 'conflict') {
        expect(error.textContent).toContain('Пересечение в расписании');
        expect(panel.queryByRole('button', { name: 'Повторить отправку' })).toBeNull();
        return;
      }
      fireEvent.click(await panel.findByRole('button', { name: 'Повторить отправку' }));
      expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
    }
    const result = await screen.findByRole('link', { name: 'Открыть занятие' });
    expect(result.getAttribute('href')).toBe('#lesson/41');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(location.hash).toBe('');
  },
);

it('refreshes lessons without navigating back when the creation panel has closed', async () => {
  vi.spyOn(api, 'POST').mockResolvedValueOnce({ data: {}, response: new Response() });
  const client = show(<Calendar studentId={8} action="new" month="2031-02" />);
  const refresh = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  fireEvent.click(screen.getByRole('button', { name: 'Добавить урок' }));
  cleanup();
  window.history.replaceState(null, '', '/#students');
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(location.hash).toBe('#students');
});

it.each(['conflict', 'success'])(
  'rejects a late series preview (%s) after switching days',
  async (outcome) => {
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const post = vi.spyOn(api, 'POST').mockImplementationOnce(async () => {
      await waiting;
      if (outcome === 'conflict')
        throw new RequestError(409, 'lesson.overlap', 'Пересечение в старой дате');
      return { data: { confirmed: 'old-day' }, response: new Response() };
    });
    show(<Calendar studentId={8} action="series" month="2031-02" />);
    fireEvent.click(screen.getByRole('button', { name: 'Проверить даты' }));
    expect(post).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '6 февраля, занятий 0' }));
    release();
    expect((await screen.findByRole('alert')).textContent).toContain('Дата изменилась');
    expect(screen.queryByRole('button', { name: 'Подтвердить серию' })).toBeNull();
  },
);

it.each(['grid', 'input'])(
  'keeps a pending confirmation mounted and reports its success after a synthetic change via %s',
  async (source) => {
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const post = vi
      .spyOn(api, 'POST')
      .mockResolvedValueOnce({ data: { confirmed: 'old-day' }, response: new Response() })
      .mockImplementationOnce(async () => {
        await waiting;
        return { data: {}, response: new Response() };
      });
    const client = show(<Calendar studentId={8} action="series" month="2031-02" />);
    const refresh = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
    const date = screen.getByLabelText<HTMLInputElement>(/Дата и время/);
    const check = screen.getByRole('button', { name: 'Проверить даты' });
    fireEvent.click(check);
    const confirm = await screen.findByRole('button', { name: 'Подтвердить серию' });
    fireEvent.click(confirm);
    expect(date.matches(':disabled')).toBe(true);
    if (source === 'grid') fireEvent.click(screen.getByRole('button', { name: '6 февраля, занятий 0' }));
    else fireEvent.change(date, { target: { value: '2031-02-06T14:40' } });
    expect(date.value).toBe('2031-02-01T10:00');
    expect(confirm.closest('form')?.dataset.pending).toBe('true');
    expect(confirm.isConnected).toBe(true);
    fireEvent.click(check);
    expect(post).toHaveBeenCalledTimes(2);
    release();
    const link = await screen.findByRole('link', { name: 'Открыть в календаре' });
    expect(link.getAttribute('href')).toBe('#calendar/8/0/2031-02');
    expect(screen.getByRole('status').textContent).toContain('Создано занятий · 8');
    expect(refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(location.hash).toBe('');
  },
);

it('preserves the pupil’s month link without planning controls or duplicate lesson links', () => {
  show(<Calendar studentId={0} action="new" month="2031-02" />, 'student');
  expect(screen.queryByRole('region', { name: 'Запланировать' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Изменить' })).toBeNull();
  expect(screen.getByRole('link', { name: 'Следующий месяц' }).getAttribute('href')).toBe(
    '#calendar/0/0/2031-03',
  );
  expect(screen.getByRole('link', { name: 'Встреча 1' }).getAttribute('href')).toBe('#lesson/1');
  expect(
    within(screen.getByRole('region', { name: 'Список занятий' })).getAllByRole('link'),
  ).toHaveLength(6);
});

function RoutedProgram() {
  const { id, month } = useRoute();
  return <Program studentId={id} initialMonth={month} />;
}

it('restores a programme draft if the month change is cancelled and keeps accepted months in the URL', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  window.history.replaceState(null, '', '/#student/8/2031-02');
  show(<RoutedProgram />);
  const month = screen.getByLabelText<HTMLInputElement>('Месяц');
  const goal = screen.getByLabelText<HTMLTextAreaElement>('Цель месяца');
  fireEvent.change(goal, { target: { value: 'В музее' } });
  fireEvent.change(month, { target: { value: '2031-03' } });
  await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  expect(location.hash).toBe('#student/8/2031-02');
  expect(month.value).toBe('2031-02');
  expect(goal.isConnected && goal.value).toBe('В музее');
  fireEvent.change(month, { target: { value: '2031-03' } });
  await waitFor(() => expect(month.value).toBe('2031-03'));
  expect(location.hash).toBe('#student/8/2031-03');
  expect(screen.getByLabelText<HTMLTextAreaElement>('Цель месяца').value).toBe('');
});
