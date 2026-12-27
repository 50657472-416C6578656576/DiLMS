import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Account, type Profile } from '../../shared/api/queries';
import { api, RequestError } from '../../shared/api/client';
import { Program } from '../../features/planning';
import { useRoute } from '../route';
import Calendar from '../Calendar';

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
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  show(<Calendar studentId={0} action="new" month="2031-02" />);
  const panel = within(screen.getByRole('region', { name: 'Запланировать' }));
  expect(document.activeElement).toBe(panel.getByRole('combobox', { name: 'Ученик' }));
  const title = panel.getByRole<HTMLInputElement>('textbox', { name: 'Тема' });
  fireEvent.change(title, { target: { value: 'Несохранённая тема' } });
  fireEvent.click(panel.getByRole('button', { name: 'Серия' }));
  expect(confirm).toHaveBeenCalledOnce();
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
  'keeps the new date and draft after a late POST %s',
  async (outcome) => {
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const post = vi.spyOn(api, 'POST').mockImplementationOnce(async () => {
      await waiting;
      if (outcome === 'failure') throw new Error('offline');
      if (outcome === 'conflict')
        throw new RequestError(409, 'lesson.overlap', 'Пересечение в старой дате');
      return { data: {}, response: new Response() };
    });
    const client = show(<Calendar studentId={8} action="new" month="2031-02" />);
    vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
    const panel = within(screen.getByRole('region', { name: 'Запланировать' }));
    const title = panel.getByLabelText<HTMLInputElement>('Тема');
    fireEvent.change(title, { target: { value: 'Парк' } });
    fireEvent.click(panel.getByRole('button', { name: 'Добавить урок' }));
    expect(post).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '6 февраля, занятий 0' }));
    release();
    await panel.findByRole('button', { name: 'Добавить урок' });
    expect(panel.queryByRole('button', { name: 'Повторить отправку' })).toBeNull();
    expect(panel.getByLabelText<HTMLInputElement>(/Дата и время/).value).toBe('2031-02-06T10:00');
    expect(title.isConnected && title.value).toBe('Парк');
    expect(panel.queryByRole('alert')).toBeNull();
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
  'keeps a new preview after a date change via %s and a late series confirmation',
  async (source) => {
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(api, 'POST')
      .mockResolvedValueOnce({ data: { confirmed: 'old-day' }, response: new Response() })
      .mockImplementationOnce(async () => {
        await waiting;
        return { data: {}, response: new Response() };
      })
      .mockResolvedValueOnce({ data: { confirmed: 'new-day' }, response: new Response() });
    const client = show(<Calendar studentId={8} action="series" month="2031-02" />);
    const refresh = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Проверить даты' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Подтвердить серию' }));
    if (source === 'grid') fireEvent.click(screen.getByRole('button', { name: '6 февраля, занятий 0' }));
    else
      fireEvent.change(screen.getByLabelText(/Дата и время/), { target: { value: '2031-02-06T14:40' } });
    expect(screen.queryByRole('button', { name: 'Подтвердить серию' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Проверить даты' }));
    const confirm = await screen.findByRole('button', { name: 'Подтвердить серию' });
    release();
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(confirm.isConnected).toBe(true);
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
