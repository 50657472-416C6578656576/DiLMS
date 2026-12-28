import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { Schedule } from './Calendar';
import { Program } from './Create';

afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
});

const month = '2037-02';
const people = [
  { id: 8, name: 'Алиса', timezone: 'UTC', call_url: '' },
  { id: 9, name: 'Борис', timezone: 'UTC', call_url: '' },
];
const lessons = [1, 2, 3, 4].map((id) => ({
  id,
  student_id: id === 4 ? 9 : 8,
  title: 'Встреча ' + id,
  start: '2037-02-0' + id + 'T09:00:00Z',
  duration: 40,
  status: id === 3 ? 'cancelled' : 'planned',
  version: 3,
  published: false,
  series_id: id === 4 ? 22 : 11,
  series_version: 6,
  individual_time: id === 2,
}));

function show(page: 'student' | 'series' | 'move' | 'program' | 'copy', store?: QueryClient) {
  const pupil = page === 'student';
  const user: Profile = {
    id: 1,
    name: 'Тест',
    role: pupil ? 'student' : 'teacher',
    timezone: 'Europe/Moscow',
    student_id: pupil ? 8 : null,
    version: 1,
  };
  const client =
    store ?? new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const scope = [1, user.id, user.role];
  const student = page === 'series' || page === 'copy' ? 8 : 0;
  client.setQueryData(
    [...scope, 'lessons', student, user.timezone, month],
    pupil
      ? lessons.slice(0, 2).map(({ id, title, start, duration, status }) => ({
          id,
          title,
          start,
          duration,
          status,
          student_id: 8,
        }))
      : page === 'copy'
        ? lessons.filter((lesson) => lesson.student_id === 8)
        : lessons,
  );
  if (page === 'copy')
    client.setQueryData(
      [...scope, 'plans', 9],
      [{ month: '2037-04', version: 0, goal: 'Своя цель', items: [] }],
    );
  client.setQueryData(
    [...scope, 'plans', 8],
    [
      {
        month,
        version: 4,
        goal: 'В поездке',
        items: [
          { material_id: 13, title: ' ' },
          { material_id: 17, title: 'На улице' },
        ],
      },
    ],
  );
  return render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        {page === 'program' ? (
          <Program studentId={8} initialMonth={month} />
        ) : (
          <Schedule
            studentId={student}
            people={pupil ? [] : people}
            month={month}
            action={page === 'series' ? 'series' : ''}
          >
            {pupil && <p>Длинная цель месяца</p>}
          </Schedule>
        )}
      </Account.Provider>
    </QueryClientProvider>,
  );
}

function openCopy(client?: QueryClient) {
  show('copy', client);
  fireEvent.click(screen.getByRole('button', { name: 'Копировать программу' }));
  const panel = within(screen.getByRole('dialog', { name: 'Копировать программу' }));
  fireEvent.change(panel.getByLabelText('Кому'), { target: { value: '9' } });
  return panel;
}

it('copies a programme to another pupil without sending the original goal by default', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValueOnce({ data: { goal: null, confirmed: 'no-goal' }, response: new Response() })
    .mockResolvedValueOnce({ data: {}, response: new Response() });
  const panel = openCopy();
  expect(
    panel.getByRole<HTMLInputElement>('checkbox', { name: /Скопировать цель месяца/ }).checked,
  ).toBe(false);
  expect(panel.queryByLabelText('Цель месяца для ученика')).toBeNull();
  fireEvent.click(panel.getByRole('button', { name: 'Проверить копию' }));
  await panel.findByText(/Цель месяца не копируется/);
  expect(post).toHaveBeenCalledOnce();
  fireEvent.click(panel.getByRole('button', { name: 'Скопировать' }));
  await screen.findByRole('link', { name: 'Открыть календарь · Борис' });
  expect(post).toHaveBeenCalledTimes(2);
  for (const request of [post.mock.calls[0]?.[1], post.mock.calls[1]?.[1]]) {
    expect(request).not.toHaveProperty('body.copy_goal');
    expect(JSON.stringify(request)).not.toContain('В поездке');
  }
});

it('limits a goal draft to the selected recipient and month, protects an existing goal and confirms the edited text', async () => {
  const text = 'Заказать билет';
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValueOnce({ data: { goal: text, confirmed: 'first' }, response: new Response() })
    .mockResolvedValueOnce({
      data: { goal: 'Спросить дорогу', confirmed: 'updated' },
      response: new Response(),
    })
    .mockResolvedValueOnce({ data: {}, response: new Response() });
  const panel = openCopy();
  const checkbox = () =>
    panel.getByRole<HTMLInputElement>('checkbox', { name: /Скопировать цель месяца/ });
  const field = () => panel.getByLabelText<HTMLTextAreaElement>('Цель месяца для ученика');
  fireEvent.click(checkbox());
  expect(field().value).toBe('В поездке');
  fireEvent.change(field(), { target: { value: text } });
  fireEvent.change(panel.getByLabelText('Кому'), { target: { value: '8' } });
  expect(checkbox().checked).toBe(false);
  fireEvent.click(checkbox());
  expect(field().value).toBe('В поездке');
  fireEvent.change(panel.getByLabelText('Кому'), { target: { value: '9' } });
  expect(checkbox().checked).toBe(false);
  fireEvent.click(checkbox());
  expect(field().value).toBe(text);
  fireEvent.change(panel.getByLabelText('На какой месяц'), { target: { value: '2037-04' } });
  expect(panel.queryByRole('checkbox', { name: /Скопировать цель месяца/ })).toBeNull();
  expect(panel.getByText(/Цель на этот месяц уже задана/)).toBeTruthy();
  fireEvent.change(panel.getByLabelText('На какой месяц'), { target: { value: '2037-03' } });
  expect(checkbox().checked).toBe(false);
  fireEvent.click(checkbox());
  expect(field().value).toBe(text);
  const review = panel.getByRole('button', { name: 'Проверить копию' });
  fireEvent.click(review);
  await panel.findByText('Ученик сразу увидит цель месяца');
  expect(panel.getByText(text, { selector: 'p' })).toBeTruthy();
  expect(post).toHaveBeenCalledOnce();
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    body: { student_id: 9, copy_goal: { source_version: 4, text } },
  });
  fireEvent.change(field(), { target: { value: 'Спросить дорогу' } });
  expect(panel.queryByRole('button', { name: 'Скопировать' })).toBeNull();
  fireEvent.click(review);
  await panel.findByText('Спросить дорогу', { selector: 'p' });
  fireEvent.click(panel.getByRole('button', { name: 'Скопировать' }));
  await screen.findByRole('link', { name: 'Открыть календарь · Борис' });
  expect(post).toHaveBeenLastCalledWith(
    '/api/v2/program-copies',
    expect.objectContaining({
      body: expect.objectContaining({
        student_id: 9,
        confirmed: 'updated',
        copy_goal: { source_version: 4, text: 'Спросить дорогу' },
      }),
    }),
  );
});

it('replays the original copy even when the recipient goal is found after a lost response', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  const target = [1, 1, 'teacher', 'plans', 9];
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValueOnce({
      data: { goal: 'В поездке', confirmed: 'receipt' },
      response: new Response(),
    })
    .mockImplementationOnce(async () => {
      client.setQueryData(target, [{ month: '2037-03', version: 1, goal: 'В поездке', items: [] }]);
      throw new RequestError(503, 'offline', 'Нет связи');
    })
    .mockResolvedValueOnce({ data: {}, response: new Response() });
  const panel = openCopy(client);
  fireEvent.click(panel.getByRole('checkbox', { name: /Скопировать цель месяца/ }));
  fireEvent.click(panel.getByRole('button', { name: 'Проверить копию' }));
  fireEvent.click(await panel.findByRole('button', { name: 'Скопировать' }));
  await panel.findByText(/Цель на этот месяц уже задана/);
  fireEvent.click(await panel.findByRole('button', { name: 'Повторить отправку' }));
  await screen.findByRole('link', { name: 'Открыть календарь · Борис' });
  expect(post).toHaveBeenCalledTimes(3);
  expect(post.mock.calls[1]).toEqual(post.mock.calls[2]);
});

it('cannot confirm when the preview would share a goal the teacher never chose', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValueOnce({
    data: { goal: 'Неожиданная цель', confirmed: 'unexpected' },
    response: new Response(),
  });
  const panel = openCopy();
  fireEvent.click(panel.getByRole('button', { name: 'Проверить копию' }));
  expect((await panel.findByRole('alert')).textContent).toContain('Не удалось проверить цель');
  expect(panel.queryByRole('button', { name: 'Скопировать' })).toBeNull();
  expect(post).toHaveBeenCalledOnce();
});

it('anchors two weekly meetings to the chosen day and previews the true end before confirmation', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValue({ data: { confirmed: 'test' }, response: new Response() });
  show('series');
  const panel = within(screen.getByRole('region', { name: 'Запланировать' }));
  expect(panel.getByText(/Начало · .*1 февраля 2037/)).toBeTruthy();
  expect(panel.getByText(/Последнее занятие · .*25 февраля 2037/)).toBeTruthy();
  expect(panel.queryByText(/следующем месяце/)).toBeNull();
  expect(panel.getByRole('link', { name: 'программе месяца' }).getAttribute('href')).toBe(
    '#student/8/2037-02',
  );
  const draft = panel.getByLabelText<HTMLTextAreaElement>('Темы по одной на строку');
  fireEvent.change(draft, { target: { value: 'Станция' } });
  fireEvent.click(screen.getByRole('button', { name: '27 февраля, занятий 0' }));
  expect(panel.getByLabelText<HTMLInputElement>('Пт').checked).toBe(true);
  expect(panel.getByLabelText<HTMLInputElement>('Пн').checked).toBe(true);
  expect(panel.getByLabelText<HTMLInputElement>('Вс').checked).toBe(false);
  expect(panel.getByText(/следующем месяце/)).toBeTruthy();
  fireEvent.click(panel.getByLabelText('Пн'));
  fireEvent.change(panel.getByLabelText('Количество занятий'), { target: { value: '2' } });
  expect(panel.getByText(/Последнее занятие · .*6 марта 2037/)).toBeTruthy();
  fireEvent.click(panel.getByRole('button', { name: 'Проверить даты' }));
  await panel.findByRole('button', { name: 'Подтвердить серию' });
  expect(panel.getByRole('status').textContent).toBe('Даты проверены');
  expect(post).toHaveBeenCalledWith('/api/v2/lesson-series/previews', {
    body: {
      student_id: 8,
      timezone: 'Europe/Moscow',
      dates: [
        { start: '2037-02-27T10:00:00+03:00', duration: 60, title: 'Станция' },
        { start: '2037-03-06T10:00:00+03:00', duration: 60, title: 'Урок 2' },
      ],
    },
  });
  fireEvent.change(panel.getByLabelText(/Дата и время/), { target: { value: '2037-03-02T12:15' } });
  expect(panel.queryByRole('button', { name: 'Подтвердить серию' })).toBeNull();
  expect(panel.getByLabelText<HTMLInputElement>('Пн').checked).toBe(true);
  expect(panel.getByLabelText<HTMLInputElement>('Пт').checked).toBe(false);
  expect(panel.getByText(/Последнее занятие · .*9 марта 2037/)).toBeTruthy();
  expect(draft.isConnected && draft.value).toBe('Станция');
});

it('keeps the series draft protected when a grid pick invalidates the checked dates', async () => {
  vi.spyOn(api, 'POST').mockResolvedValue({ data: { confirmed: 'test' }, response: new Response() });
  show('series');
  const draft = screen.getByLabelText<HTMLTextAreaElement>('Темы по одной на строку');
  fireEvent.change(draft, { target: { value: 'Станция' } });
  fireEvent.click(screen.getByRole('button', { name: 'Проверить даты' }));
  await screen.findByRole('button', { name: 'Подтвердить серию' });
  fireEvent.click(screen.getByRole('button', { name: '27 февраля, занятий 0' }));
  expect(screen.queryByRole('button', { name: 'Подтвердить серию' })).toBeNull();
  expect(screen.getByRole('alert').textContent).toContain('Проверьте даты ещё раз');
  fireEvent.click(screen.getByRole('button', { name: 'Урок' }));
  fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
  expect(draft.isConnected && draft.value).toBe('Станция');
});

it('locks all planning controls during confirmation and retries a delayed failure with the reviewed body and key', async () => {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValueOnce({ data: { confirmed: 'checked-dates' }, response: new Response() })
    .mockImplementationOnce(async () => {
      await waiting;
      throw new Error('offline');
    })
    .mockResolvedValueOnce({ data: {}, response: new Response() });
  show('series');
  const dialog = screen.getByRole('dialog', { name: 'План на месяц' });
  const panel = within(dialog);
  const title = panel.getByLabelText<HTMLTextAreaElement>('Темы по одной на строку');
  fireEvent.change(title, { target: { value: 'Город' } });
  fireEvent.click(panel.getByRole('button', { name: 'Проверить даты' }));
  const confirm = await panel.findByRole('button', { name: 'Подтвердить серию' });
  fireEvent.click(confirm);
  for (const control of dialog.querySelectorAll('input, textarea, select, button')) {
    expect(control.matches(':disabled')).toBe(true);
  }
  expect(panel.queryByRole('link', { name: 'программе месяца' })).toBeNull();
  fireEvent.click(panel.getByText('программе месяца'));
  fireEvent.click(panel.getByRole('button', { name: 'Урок' }));
  fireEvent.click(panel.getByRole('button', { name: 'Закрыть' }));
  fireEvent.change(panel.getByLabelText('Ученик'), { target: { value: '9' } });
  expect(panel.getByLabelText<HTMLSelectElement>('Ученик').value).toBe('8');
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(confirm.closest('form')?.dataset.pending).toBe('true');
  expect(post).toHaveBeenCalledTimes(2);
  release();
  const retry = await panel.findByRole('button', { name: 'Повторить отправку' });
  expect(panel.getByRole('alert').textContent).toContain('Проверьте соединение');
  expect(panel.getByRole('link', { name: 'программе месяца' }).getAttribute('href')).toBe(
    '#student/8/2037-02',
  );
  expect(title.matches(':disabled')).toBe(false);
  expect(title.value).toBe('Город');
  expect(panel.getByRole('list', { name: 'Даты занятий' }).textContent).toContain('Город');
  fireEvent.click(retry);
  await screen.findByRole('link', { name: 'Открыть в календаре' });
  expect(post).toHaveBeenCalledTimes(3);
  expect(post.mock.calls[1]).toEqual([
    '/api/v2/lesson-series',
    {
      headers: { 'Idempotency-Key': expect.any(String) },
      body: expect.objectContaining({ student_id: 8, confirmed: 'checked-dates' }),
    },
  ]);
  expect(post.mock.calls[2]).toEqual(post.mock.calls[1]);
  expect(location.hash).toBe('');
});

it('edits an individual meeting and returns from a nested series move without losing the day', async () => {
  const patch = vi.spyOn(api, 'PATCH').mockResolvedValueOnce({ data: {}, response: new Response() });
  show('move');
  const firstDay = screen.getByRole('button', { name: '1 февраля, занятий 1' });
  fireEvent.click(firstDay);
  fireEvent.click(screen.getByRole('button', { name: 'Изменить' }));
  const panel = within(screen.getByRole('dialog', { name: 'Настройки занятия' }));
  fireEvent.click(panel.getByRole('button', { name: /Перенести серию №11/ }));
  const move = within(screen.getByRole('dialog', { name: 'Перенести серию №11 · Алиса' }));
  expect(move.getByRole('checkbox', { name: /Встреча 2/ })).toBeTruthy();
  expect(move.queryByRole('checkbox', { name: /Встреча 4/ })).toBeNull();
  fireEvent.click(move.getByRole('button', { name: 'Закрыть' }));
  fireEvent.change(panel.getByLabelText('Минуты'), { target: { value: '45' } });
  expect(panel.getByRole<HTMLButtonElement>('button', { name: /Перенести серию №11/ }).disabled).toBe(
    true,
  );
  fireEvent.click(panel.getByRole('button', { name: 'Изменить встречу' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(firstDay.getAttribute('aria-pressed')).toBe('true');
  expect(patch).toHaveBeenCalledWith('/api/v2/lessons/{lesson_id}', {
    params: { path: { lesson_id: 1 } },
    body: {
      expected_version: 3,
      start: '2037-02-01T12:00:00+03:00',
      duration: 45,
      call_url: '',
      status: 'planned',
    },
  });
});

it('identifies each series and sends only the selected planned lessons, respecting exceptions', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  show('move');
  const summary = screen.getByText(/Перенести серию №11 · Алиса/);
  expect(summary.textContent).toMatch(/1 февраля.*2 февраля/);
  expect(screen.getByText(/Перенести серию №22 · Борис/)).toBeTruthy();
  fireEvent.click(summary);
  const dialog = screen.getByRole('dialog', { name: 'Перенести серию №11 · Алиса' });
  const panel = within(dialog);
  const submit = panel.getByRole('button', { name: 'Подтвердить перенос' });
  fireEvent.click(submit);
  expect((await panel.findByRole('alert')).textContent).toContain('Отметьте занятия');
  expect(post).not.toHaveBeenCalled();
  expect(panel.queryByRole('checkbox', { name: /Встреча 3/ })).toBeNull();
  const exception = panel.getByRole<HTMLInputElement>('checkbox', { name: /Встреча 2.*2 февраля/ });
  expect(exception.disabled).toBe(true);
  const toggle = panel.getByLabelText('Включить индивидуальные переносы');
  fireEvent.click(toggle);
  fireEvent.click(exception);
  fireEvent.click(toggle);
  fireEvent.click(panel.getByRole('checkbox', { name: /Встреча 1.*1 февраля/ }));
  fireEvent.change(panel.getByLabelText(/Новое время · Встреча 1/), {
    target: { value: '2037-02-11T11:00' },
  });
  fireEvent.click(submit);
  await waitFor(() => expect(dialog.isConnected).toBe(false));
  expect(post).toHaveBeenCalledWith(
    '/api/v2/lesson-series/{series_id}/moves',
    expect.objectContaining({
      params: { path: { series_id: 11 } },
      body: {
        expected_version: 6,
        timezone: 'Europe/Moscow',
        include_individual: false,
        dates: [{ lesson_id: 1, expected_version: 3, start: '2037-02-11T11:00:00+03:00' }],
      },
    }),
  );
});

it('explains plan visibility, labels unnamed topics and saves only the kept items', async () => {
  const put = vi.spyOn(api, 'PUT').mockResolvedValue({ data: {}, response: new Response() });
  show('program');
  expect(screen.getByRole('link', { name: 'Предыдущий месяц' }).getAttribute('href')).toBe(
    '#student/8/2037-01',
  );
  expect(screen.getByRole('link', { name: 'Следующий месяц' }).getAttribute('href')).toBe(
    '#student/8/2037-03',
  );
  expect(screen.getByText(/ученик увидит цель/)).toBeTruthy();
  expect(screen.getByText(/Список тем виден только вам/)).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: /№1 «Без названия»/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  await screen.findByRole('status');
  expect(put).toHaveBeenCalledWith('/api/v2/students/{student_id}/plans/{month}', {
    params: { path: { student_id: 8, month } },
    body: { expected_version: 4, goal: 'В поездке', items: [{ material_id: 17, title: 'На улице' }] },
  });
});

it('restores a pupil’s day before the goal on Back and leaves other history fields intact', async () => {
  const hash = '#calendar/0/0/' + month;
  history.replaceState({ workOrigin: '#practice' }, '', '/' + hash);
  const view = show('student');
  const first = () => screen.getByRole('button', { name: '1 февраля, занятий 1' });
  fireEvent.click(first());
  expect(history.state.workOrigin).toBe('#practice');
  expect(location.hash).toBe(hash);
  expect(screen.getByRole('heading', { name: /воскресенье, 1 февраля/ })).toBeTruthy();
  const lesson = screen.getByRole('link', { name: 'Встреча 1' });
  expect(
    lesson.compareDocumentPosition(screen.getByText('Длинная цель месяца')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  fireEvent.click(lesson);
  await waitFor(() => expect(location.hash).toBe('#lesson/1'));
  view.unmount();
  history.back();
  await waitFor(() => expect(location.hash).toBe(hash));
  show('student');
  expect(first().getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByRole('link', { name: 'Встреча 2' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Весь месяц' }));
  expect(history.state.workOrigin).toBe('#practice');
  expect(screen.getByRole('link', { name: 'Встреча 2' })).toBeTruthy();
  cleanup();
  show('student');
  expect(first().getAttribute('aria-pressed')).toBe('false');
});
