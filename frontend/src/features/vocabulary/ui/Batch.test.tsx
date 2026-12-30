import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { Batch } from './Batch';
import type { Entry } from './Words';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const user: Profile = {
  id: 1,
  role: 'teacher',
  student_id: null,
  name: 'Teacher',
  timezone: 'UTC',
  version: 1,
  studio: {
    name: 'Studio',
    default_language: 'ru' as const,
    slogan: '',
    teacher: 'Teacher',
    duration: 60,
    timezone: 'UTC',
    voice_minutes: 2,
    messenger_url: '',
    version: 1,
    mascot: false,
  },
};
const lesson = {
  id: 9,
  student_id: 3,
  material_id: 7,
  material_version: 11,
  version: 4,
  published: true,
  title: 'Transport',
  start: '2037-01-02T10:00:00Z',
  status: 'planned',
};
const word: Entry = {
  id: 4,
  term: 'car',
  translation: 'машина',
  student_id: 3,
  lesson_id: null,
  topic: '',
  review: null,
  version: 1,
  meaning_version: 1,
  examples_version: 1,
  definition: 'a road vehicle',
  aliases: [],
  examples: ['A car is a car.', 'I own a car.'],
  archived: false,
  own: true,
};
const other = { ...word, id: 5, term: 'automobile' };
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const change = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });

function mount(items: Entry[] = [word, other]) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  vi.spyOn(client, 'invalidateQueries').mockResolvedValue();
  const key = [1, user.id, user.role, 'word-lessons', lesson.student_id];
  client.setQueryData(key, [lesson, { ...lesson, id: 10, published: false }]);
  const post = vi.spyOn(api, 'POST');
  const get = vi.spyOn(api, 'GET').mockResolvedValue({
    data: { role: 'teacher', lesson },
    response: new Response(),
  });
  const view = (entries: Entry[]) => (
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Batch student_id={lesson.student_id} items={entries} room={undefined} />
      </Account.Provider>
    </QueryClientProvider>
  );
  const { rerender } = render(view(items));
  fireEvent.click(button('Составить задания'));
  return { post, get, client, key, update: (entries: Entry[]) => rerender(view(entries)) };
}

it('shows actual clues for untranslated words and skips private or unusable examples', () => {
  const { post, get } = mount([
    { ...word, translation: '' },
    { ...other, translation: '', definition: 'An automobile', examples: ['No match.'] },
    { ...word, id: 6, lesson_id: 10 },
    { ...word, id: 7, student_id: 15 },
    { ...word, id: 8, archived: true },
  ]);
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.getByText(/Подходящих слов нет/)).toBeTruthy();
  change('По чему вспомнить', 'definition');
  expect(screen.getByRole('checkbox', { name: 'car a road vehicle' })).toBeTruthy();
  fireEvent.click(button('Выбрать все'));
  change('По чему вспомнить', 'context');
  expect(screen.getByRole('checkbox', { name: 'car I own a ___.', checked: false })).toBeTruthy();
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  expect(screen.getByText(/ровно один раз/)).toBeTruthy();
  expect(get).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

it('keeps unchanged picks when a selected entry and lesson change before preview', async () => {
  const { client, key, update, post } = mount();
  change('Урок', '9');
  fireEvent.click(button('Выбрать все'));
  update([{ ...word, version: 2 }, other]);
  expect(button('Предпросмотр упражнений').disabled).toBe(true);
  fireEvent.click(button('Убрать изменившиеся слова'));
  expect(screen.getByRole('checkbox', { name: /automobile/, checked: true })).toBeTruthy();
  expect(button('Предпросмотр упражнений').disabled).toBe(false);
  client.setQueryData(key, [{ ...lesson, version: 5 }]);
  await screen.findByText(/Урок изменился/);
  expect(button('Предпросмотр упражнений').disabled).toBe(true);
  change('Урок', '9');
  expect(button('Предпросмотр упражнений').disabled).toBe(false);
  fireEvent.click(button('Снять выбор'));
  expect(screen.queryByRole('checkbox', { checked: true })).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it('explains merged questions and requires confirmation again after a refreshed preview', async () => {
  const { post } = mount();
  const original = { prompt: 'машина — ___', accepted: ['car', 'automobile'] };
  const updated = { ...original, accepted: [...original.accepted, 'auto'] };
  post
    .mockResolvedValueOnce({ data: { preview: [original] }, response: new Response() })
    .mockRejectedValueOnce(new RequestError(409, 'vocabulary.preview_changed', 'Обновите предпросмотр'))
    .mockResolvedValueOnce({ data: { preview: [updated] }, response: new Response() })
    .mockResolvedValueOnce({ data: { created: 1, lesson_id: 9 }, response: new Response() });
  change('Урок', '9');
  change('Срок', '2037-02-01');
  fireEvent.click(button('Выбрать все'));
  fireEvent.click(button('Предпросмотр упражнений'));
  await screen.findByText(/Одинаковые вопросы объединены/);
  expect(screen.getByText(/На дом · .*10:00 · Transport/)).toBeTruthy();
  expect(screen.getByText(/1 февраля 2037/).tagName).toBe('TIME');
  expect(screen.getByText(/После подтверждения ученик увидит/)).toBeTruthy();
  expect(screen.getByText('car / automobile')).toBeTruthy();
  fireEvent.click(button('Подтвердить выдачу'));
  await screen.findByText(/Предпросмотр обновлён/);
  expect(screen.queryByText('Обновите предпросмотр')).toBeNull();
  expect(screen.getByText('car / automobile / auto')).toBeTruthy();
  expect(post).toHaveBeenCalledTimes(3);
  fireEvent.click(button('Подтвердить выдачу'));
  await screen.findByText('Добавлено упражнений · 1');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(post.mock.calls.at(-1)?.[1]).toMatchObject({ body: { confirmed: [updated] } });
});

it('retries an uncertain warmup exactly once with the same key even after a refresh', async () => {
  const { post, update } = mount();
  post
    .mockResolvedValueOnce({
      data: { preview: [{ prompt: 'машина — ___', accepted: ['car'] }] },
      response: new Response(),
    })
    .mockRejectedValueOnce(new RequestError(503, 'unavailable', 'Сбой сети'))
    .mockResolvedValueOnce({ data: { created: 1, lesson_id: 9 }, response: new Response() });
  change('Куда добавить', 'warmup');
  change('Урок', '9');
  fireEvent.click(screen.getByRole('checkbox', { name: /car/ }));
  fireEvent.click(button('Предпросмотр упражнений'));
  await screen.findByText(/Разминка останется скрытой/);
  fireEvent.click(button('Подтвердить выдачу'));
  await screen.findByText('Сбой сети');
  update([{ ...word, version: 2 }, other]);
  await waitFor(() => expect(button('Повторить отправку').disabled).toBe(false));
  fireEvent.click(button('Повторить отправку'));
  await screen.findByText(/Разминка пока скрыта/);
  expect(post).toHaveBeenCalledTimes(3);
  expect(post.mock.calls[2]).toEqual(post.mock.calls[1]);
  expect(screen.queryByRole('alert')).toBeNull();
});
