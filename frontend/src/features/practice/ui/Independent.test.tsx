import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RequestError } from '../../../shared/api/client';
import type * as Transport from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { hasUnsavedChanges } from '../../../shared/lib/navigation';
import type { Assignment } from '../api';
import { Independent } from './Independent';

const network = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../../shared/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof Transport>();
  return { ...actual, api: network };
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const user: Profile = {
  id: 2,
  student_id: 5,
  role: 'student',
  name: 'Pupil',
  version: 1,
  timezone: 'UTC',
  messenger_url: '',
};
const listening: Assignment = {
  id: 9,
  lesson_id: 11,
  material_id: 15,
  block_id: 17,
  block_revision_id: 19,
  version: 22,
  mode: 'homework',
  kind: 'listening',
  prompt: 'Listen and complete',
  options: [{ id: 7, text: 'What time?' }],
  status: 'correct',
  due: null,
  priority: false,
  hint: null,
  draft: null,
  draft_cleared: false,
  attempts: [],
  assets: [{ id: 37, filename: 'time.wav', mime: 'audio/wav' }],
  adaptation: null,
  retired: false,
  skill: 'Time',
};
const pool: Transport.Read<'/api/v2/students/{student_id}/independent'> = {
  items: [listening],
  skills: [
    { skill: 'Time', count: 1 },
    { skill: '', count: 1 },
  ],
  history: { total: 3, correct: 1, assisted: 1 },
  next_cursor: null,
};
function show() {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Independent id={5} />
      </Account.Provider>
    </QueryClientProvider>,
  );
  return client;
}

it('starts an order exercise with an empty answer and only checks a complete phrase', async () => {
  const order = {
    ...listening,
    kind: 'order',
    prompt: 'Order the words',
    assets: [],
    options: [
      { id: 3, text: 'go' },
      { id: 5, text: 'We' },
    ],
  };
  network.GET.mockResolvedValue({ data: { ...pool, items: [order] } });
  network.POST.mockResolvedValue({ data: { id: 11, correct: true, assisted: false } });
  show();
  const check = await screen.findByRole<HTMLButtonElement>('button', { name: 'Проверить себя' });
  expect(check.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Добавить «We»' }));
  expect(check.disabled).toBe(true);
  expect(hasUnsavedChanges()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Добавить «go»' }));
  expect(check.disabled).toBe(false);
  fireEvent.click(check);
  await screen.findByText('We go');
  expect(hasUnsavedChanges()).toBe(false);
  expect(network.POST.mock.calls[0]?.[1].body.answer).toEqual({ type: 'order', value: [5, 3] });
});

it('explains which exercises qualify without showing empty selectors or counters', async () => {
  network.GET.mockResolvedValue({
    data: { ...pool, items: [], skills: [], history: { correct: 0, total: 0, assisted: 0 } },
  });
  show();
  await screen.findByText('Нет пройденных упражнений.');
  expect(screen.getByText(/с автоматической проверкой/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Перейти к урокам' }).getAttribute('href')).toBe('#calendar');
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText(/За всё время/)).toBeNull();
});

it('shows one task at a time and retries only the mistakes with a fresh answer and key', async () => {
  const gap = { ...listening, id: 10, kind: 'gap', prompt: 'A rainy ___', assets: [], options: [] };
  network.GET.mockResolvedValue({ data: { ...pool, items: [listening, gap] } });
  network.POST.mockResolvedValueOnce({ data: { correct: false } }).mockResolvedValue({
    data: { correct: true },
  });
  show();
  await screen.findByRole('heading', { name: 'Задание 1 из 2' });
  expect(screen.getByText(/Оценки и статус домашней работы останутся прежними/)).toBeTruthy();
  expect(screen.getByRole('textbox').getAttribute('placeholder')).toBe('Ваш ответ');
  const check = (value: string) => {
    fireEvent.change(screen.getByRole('textbox'), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить себя' }));
  };
  check('night');
  await waitFor(() => expect(screen.getByText('Есть ошибка')).toBe(document.activeElement));
  fireEvent.click(screen.getByRole('button', { name: 'Дальше' }));
  expect(screen.getByText('Задание 2 из 2')).toBe(document.activeElement);
  expect(screen.queryByText('time.wav')).toBeNull();
  check('day');
  fireEvent.click(await screen.findByRole('button', { name: 'Показать итог' }));
  expect(screen.getByText('Практика завершена')).toBe(document.activeElement);
  expect(screen.getByText('Верно 1 из 2')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Повторить трудные' }));
  expect(screen.getByText('Задание 1 из 1')).toBe(document.activeElement);
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'What time?' }).value).toBe('');
  expect(screen.getByRole('link', { name: 'time.wav' })).toBeTruthy();
  expect(screen.queryByText(gap.prompt)).toBeNull();
  check('noon');
  fireEvent.click(await screen.findByRole('button', { name: 'Показать итог' }));
  expect(screen.getByText('Верно 1 из 1')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Повторить трудные' })).toBeNull();
  expect(network.POST.mock.calls.map(([, request]) => request.body.assignment_id)).toEqual([9, 10, 9]);
  expect(network.POST.mock.calls[0]?.[1].headers).not.toEqual(network.POST.mock.calls[2]?.[1].headers);
});

it('plays an authorized listening asset and updates the result without redrawing the random pool', async () => {
  network.GET.mockResolvedValueOnce({ data: pool }).mockResolvedValue({
    data: { ...pool, history: { correct: 2, total: 4, assisted: 1 } },
  });
  network.POST.mockResolvedValue({ data: { id: 5, correct: true, assisted: false } });
  show();
  const file = await screen.findByRole('link', { name: 'time.wav' });
  expect(file.getAttribute('href')).toBe('/api/v2/assets/37');
  const audio = file.parentElement?.querySelector('audio');
  expect(audio?.getAttribute('src')).toBe('/api/v2/assets/37');
  expect(audio?.preload).toBe('none');
  expect(audio?.controls).toBe(true);
  expect(screen.getByText('Верно · 1 из 3. С подсказкой · 1.')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('What time?'), { target: { value: 'noon' } });
  fireEvent.click(screen.getByRole('button', { name: 'Проверить себя' }));
  expect(await screen.findByText('Верно · 2 из 4. С подсказкой · 1.')).toBeTruthy();
  expect(screen.getByText('Верно')).toBeTruthy();
  expect(network.GET).toHaveBeenCalledTimes(2);
  expect(network.GET.mock.calls[1]?.[1].params.query).toEqual({ selection: [9] });
  expect(network.POST).toHaveBeenCalledExactlyOnceWith('/api/v2/independent/attempts', {
    body: {
      assignment_id: 9,
      assisted: false,
      expected_version: 22,
      answer: { type: 'listening', value: [{ id: 7, text: 'noon' }] },
    },
    headers: { 'Idempotency-Key': expect.any(String) },
  });
});

it('distinguishes all skills, a named skill and exercises without a skill', async () => {
  network.GET.mockResolvedValue({ data: pool });
  show();
  const change = async (value: string) => {
    const choice = await screen.findByRole('option', { name: value });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: choice.getAttribute('value') } });
    await screen.findByText('Listen and complete');
  };
  await change('Time · 1');
  expect(screen.getByText('За всё время по выбранному навыку')).toBeTruthy();
  await change('Без навыка · 1');
  await change('Все навыки');
  expect(screen.getByText('За всё время по всем навыкам')).toBeTruthy();
  expect(network.GET.mock.calls.map(([, init]) => init.params.query)).toEqual([
    {},
    { skill: 'Time' },
    { skill: '' },
    { selection: [9] },
  ]);
});

it('returns focus to the failed answer and counts only the last check per card in this round', async () => {
  network.GET.mockResolvedValue({ data: pool });
  network.POST.mockResolvedValueOnce({
    data: { id: 5, correct: false, assisted: false },
  }).mockResolvedValueOnce({ data: { id: 6, correct: true, assisted: false } });
  show();
  const first = await screen.findByLabelText('What time?');
  fireEvent.change(first, { target: { value: 'night' } });
  fireEvent.click(screen.getByRole('button', { name: 'Проверить себя' }));
  const retry = await screen.findByRole('button', { name: 'Исправить ответ' });
  expect(screen.getByText('Проверено 1 из 1 · Верно 0')).toBeTruthy();
  fireEvent.click(retry);
  const field = screen.getByDisplayValue('night');
  expect(document.activeElement).toBe(field);
  expect(network.POST).toHaveBeenCalledOnce();
  fireEvent.change(field, { target: { value: 'noon' } });
  fireEvent.click(screen.getByRole('button', { name: 'Проверить себя' }));
  await screen.findByText('Проверено 1 из 1 · Верно 1');
  expect(network.POST.mock.calls[0]?.[1].headers).not.toEqual(network.POST.mock.calls[1]?.[1].headers);
  expect(screen.getByText('Верно · 1 из 3. С подсказкой · 1.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Обновить подборку' }));
  await screen.findByText('Проверено 0 из 1 · Верно 0');
  expect(screen.getByLabelText<HTMLInputElement>('What time?').value).toBe('');
});

it('keeps entered text when a hint request sees an updated due date on the same exercise', async () => {
  const item = { ...listening, hint_available: true };
  const ready = { ...pool, items: [item] };
  network.GET.mockResolvedValueOnce({ data: ready })
    .mockRejectedValueOnce(new RequestError(409, 'changed', 'Срок изменился'))
    .mockResolvedValue({ data: { ...ready, items: [{ ...item, version: 23 }] } });
  network.POST.mockResolvedValue({ data: { id: 5, correct: true, assisted: false } });
  show();
  const field = await screen.findByLabelText('What time?');
  fireEvent.change(field, { target: { value: 'noon' } });
  fireEvent.click(screen.getByRole('button', { name: 'Показать подсказку' }));
  await screen.findByText('Срок изменился');
  await waitFor(() => expect(network.GET).toHaveBeenCalledTimes(3));
  expect(screen.getByDisplayValue('noon')).toBe(field);
  fireEvent.click(screen.getByRole('button', { name: 'Проверить себя' }));
  await screen.findByText('Верно');
  expect(network.POST.mock.calls[0]?.[1].body.expected_version).toBe(23);
});

it('opens a practice hint on demand and records assistance only on that practice attempt', async () => {
  const ready = { ...pool, items: [{ ...listening, hint_available: true }] };
  network.GET.mockResolvedValueOnce({ data: ready })
    .mockResolvedValueOnce({ data: { text: 'Think of lunch.' } })
    .mockResolvedValue({ data: ready });
  network.POST.mockResolvedValue({ data: { id: 5, correct: true, assisted: true } });
  show();
  const field = await screen.findByLabelText('What time?');
  fireEvent.change(field, { target: { value: 'noon' } });
  expect(network.GET).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Показать подсказку' }));
  await screen.findByText(/Think of lunch/);
  expect(network.POST).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Проверить себя' }));
  await screen.findByText('Верно');
  expect(network.POST.mock.calls[0]?.[1].body.assisted).toBe(true);
});

it('keeps entered text and the retry key when reconnecting to a round', async () => {
  network.GET.mockResolvedValueOnce({ data: pool }).mockResolvedValue({
    data: {
      ...pool,
      items: [{ ...listening, version: 23 }],
      history: { correct: 2, total: 4, assisted: 1 },
    },
  });
  network.POST.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({
    data: { id: 5, correct: true, assisted: false },
  });
  const client = show();
  const input = await screen.findByLabelText('What time?');
  fireEvent.change(input, { target: { value: 'noon' } });
  const check = () => fireEvent.click(screen.getByRole('button', { name: 'Проверить себя' }));
  check();
  await screen.findByRole('alert');
  await act(() => client.invalidateQueries());
  await screen.findByText('Верно · 2 из 4. С подсказкой · 1.');
  expect(network.GET.mock.calls.at(-1)?.[1].params.query).toEqual({ selection: [9] });
  expect(screen.getByDisplayValue('noon')).toBe(input);
  fireEvent.click(screen.getByRole('button', { name: 'Повторить отправку' }));
  await screen.findByText('Верно');
  expect(screen.getByText('Верно · 2 из 4. С подсказкой · 1.')).toBeTruthy();
  expect(network.POST.mock.calls[0]?.[1].headers).toEqual(network.POST.mock.calls[1]?.[1].headers);
  expect(network.POST.mock.calls[1]?.[1].body).toEqual(network.POST.mock.calls[0]?.[1].body);
  expect(network.POST.mock.calls[1]?.[1].body.expected_version).toBe(22);
});
