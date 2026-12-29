import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Account, type Profile } from '../../../shared/api/queries';
import { api } from '../../../shared/api/client';
import { PracticeWords, QuickWords } from './Training';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const user: Profile = {
  id: 3,
  student_id: 9,
  role: 'student',
  version: 1,
  timezone: 'UTC',
  name: 'Pupil',
  messenger_url: '',
  voice_minutes: 2,
};
function renderQuick(terms: string[]) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData([1, 3, 'student', 'reviews', 9, true], []);
  client.setQueryData(
    [1, 3, 'student', 'quick-repeat', 9],
    terms.map((term, index) => ({ id: index + 1, translation: 'Пример ' + index, term })),
  );
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <QuickWords student_id={9} />
      </Account.Provider>
    </QueryClientProvider>,
  );
}

it('offers a local deck without recording a second scheduled review', () => {
  const send = vi.spyOn(api, 'POST');
  renderQuick(['rain', 'storm']);
  expect(screen.queryByText('rain')).toBeNull();
  fireEvent.click(screen.getByText('Показать ответ'));
  expect(screen.getByText('rain')).toBeTruthy();
  fireEvent.click(screen.getByText('Дальше'));
  expect(screen.queryByText('storm')).toBeNull();
  fireEvent.click(screen.getByText('Показать ответ'));
  fireEvent.click(screen.getByText('Завершить'));
  expect(screen.getByText('Повторение завершено.')).toBeTruthy();
  expect(send).not.toHaveBeenCalled();
});

it('shows how to start when the dictionary is empty', () => {
  renderQuick([]);
  expect(screen.getByText(/Добавьте слово в словарь/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Перейти в словарь' }).getAttribute('href')).toBe('#words');
});

function renderReview(
  quick = false,
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } }),
) {
  vi.spyOn(client, 'invalidateQueries').mockResolvedValue();
  const post = vi.spyOn(api, 'POST').mockResolvedValue({
    data: { correct: true, due_on: '2037-01-02' },
    response: new Response(),
  });
  const cards = ['rain', 'storm', 'sun', 'wind', 'snow', 'cloud'].map((term, i) => ({
    entry_id: i + 1,
    version: 1,
    meaning_version: 1,
    due_on: null,
    term,
    translation: 'Пример ' + i,
    definition: 'Example definition ' + i,
    examples: ['I see ' + term + '.'],
  }));
  client.setQueryData([1, 3, 'student', 'reviews', 9, quick], cards, {
    updatedAt: Date.parse('2037-01-01T23:58:00Z'),
  });
  if (quick)
    client.setQueryData(
      [1, 3, 'student', 'quick-repeat', 9],
      cards.map((card) => ({ ...card, id: card.entry_id, aliases: [] })),
    );
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <PracticeWords student_id={9} quick={quick} />
      </Account.Provider>
    </QueryClientProvider>,
  );
  return post;
}

it('keeps progress and effective language visible when the settings are collapsed', () => {
  renderReview();
  const toggle = screen.getByText('Вписать ответ · Английский');
  expect(toggle.closest('details')?.open).toBe(false);
  expect(screen.getByText('Слов пройдено · 0 из 6')).toBeTruthy();
  const answer = screen.getByLabelText<HTMLInputElement>('Ваш ответ');
  fireEvent.change(answer, { target: { value: 'ra' } });
  fireEvent.click(toggle);
  const mode = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Режим' });
  expect(Array.from(mode.options, (option) => option.value)).toEqual([
    'write',
    'choice',
    'cards',
    'definition',
    'context',
    'mixed',
  ]);
  fireEvent.click(toggle);
  expect(screen.getByLabelText<HTMLInputElement>('Ваш ответ').value).toBe('ra');
  fireEvent.click(toggle);
  fireEvent.change(screen.getByLabelText('Язык ответа'), { target: { value: 'ru' } });
  expect(screen.getByText('Вписать ответ · Русский')).toBeTruthy();
  fireEvent.change(mode, { target: { value: 'context' } });
  expect(screen.queryByLabelText('Язык ответа')).toBeNull();
  fireEvent.click(screen.getByText('В контексте · Английский'));
  expect(screen.getByText('I see ___.')).toBeTruthy();
  fireEvent.click(screen.getByText('Показать ответ'));
  expect(screen.getByText('rain')).toBeTruthy();
  fireEvent.click(toggle);
  fireEvent.change(mode, { target: { value: 'choice' } });
  expect(screen.getByText('Выбрать · Русский')).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Пример 0' })).toBeTruthy();
});

it.each([false, true])(
  'counts confirmed reviews and respects the session limit (quick=%s)',
  async (quick) => {
    const post = renderReview(quick);
    const count = quick ? 5 : 6;
    expect(screen.getByText('Слов пройдено · 0 из ' + count)).toBeTruthy();
    fireEvent.click(screen.getByText('Показать ответ'));
    fireEvent.change(screen.getByLabelText('Ваш ответ'), { target: { value: 'rain' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    await screen.findByText('Слов пройдено · 1 из ' + count);
    expect(screen.getByText('Пример 1')).toBeTruthy();
    expect(screen.getByText('Показать ответ')).toBeTruthy();
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      body: { direction: 'en', mode: 'write', answer: 'rain', assisted: true, entry_id: 1 },
    });
  },
);

it('keeps assistance after hiding the solution by changing language or mode', async () => {
  const post = renderReview();
  fireEvent.click(screen.getByText('Показать ответ'));
  fireEvent.click(screen.getByText('Вписать ответ · Английский'));
  const language = screen.getByLabelText('Язык ответа');
  fireEvent.change(language, { target: { value: 'ru' } });
  fireEvent.change(language, { target: { value: 'en' } });
  const mode = screen.getByLabelText('Режим');
  fireEvent.change(mode, { target: { value: 'choice' } });
  fireEvent.change(mode, { target: { value: 'write' } });
  expect(screen.queryByText('rain')).toBeNull();
  fireEvent.change(screen.getByLabelText('Ваш ответ'), { target: { value: 'rain' } });
  fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
  await screen.findByText('Пример 1');
  expect(post.mock.calls[0]?.[1]).toMatchObject({ body: { assisted: true, entry_id: 1 } });
  fireEvent.change(screen.getByLabelText('Ваш ответ'), { target: { value: 'storm' } });
  fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
  await screen.findByText('Пример 2');
  expect(post.mock.calls[1]?.[1]).toMatchObject({ body: { assisted: false, entry_id: 2 } });
});

it('offers a previously reviewed word again when the server schedules it on a new date', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  renderReview(false, client);
  fireEvent.change(screen.getByLabelText('Ваш ответ'), { target: { value: 'rain' } });
  fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
  await screen.findByText('Пример 1');
  const key = [1, 3, 'student', 'reviews', 9, false];
  const cards = client.getQueryData<object[]>(key)!;
  client.setQueryData(key, [{ ...cards[0], due_on: '2037-01-02' }], {
    updatedAt: Date.parse('2037-01-02T00:02:00Z'),
  });
  await screen.findByText('Пример 0');
  expect(screen.queryByText(/rain — Пример 0/)).toBeNull();
  expect(screen.getByText('Слов пройдено · 0 из 1')).toBeTruthy();
  expect(screen.queryByText('Все слова на сегодня повторены.')).toBeNull();
});

it('rotates supported server modes in mixed practice without sending a mixed attempt', async () => {
  const post = renderReview();
  fireEvent.click(screen.getByText('Вписать ответ · Английский'));
  fireEvent.change(screen.getByLabelText('Режим'), { target: { value: 'mixed' } });
  fireEvent.change(screen.getByLabelText('Ваш ответ'), { target: { value: 'rain' } });
  fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
  fireEvent.click(await screen.findByRole('radio', { name: 'storm' }));
  fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
  await screen.findByText('Example definition 2');
  expect(post.mock.calls[0]?.[1]).toMatchObject({ body: { mode: 'write', entry_id: 1 } });
  expect(post.mock.calls[1]?.[1]).toMatchObject({ body: { mode: 'choice', entry_id: 2 } });
});

it('requires a revealed card and an explicit rating before recording a self-check', async () => {
  const post = renderReview();
  fireEvent.click(screen.getByText('Вписать ответ · Английский'));
  fireEvent.change(screen.getByLabelText('Режим'), { target: { value: 'cards' } });
  expect(screen.queryByLabelText('Самооценка')).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Проверить' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Показать ответ' }));
  const select = screen.getByLabelText<HTMLSelectElement>('Самооценка');
  expect(select.value).toBe('');
  fireEvent.change(select, { target: { value: 'no' } });
  fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
  await screen.findByText('Пример 1');
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    body: { mode: 'cards', answer: 'no', assisted: false },
  });
});
