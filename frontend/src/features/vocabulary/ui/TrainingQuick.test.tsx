import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { QuickWords } from './Training';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  location.hash = '';
});

const user: Profile = {
  id: 2,
  role: 'student',
  student_id: 3,
  name: 'Student',
  timezone: 'UTC',
  voice_minutes: 2,
  messenger_url: '',
  version: 1,
};
const scope = [1, 2, 'student'];
const queue = [...scope, 'reviews', 3, true];
const dictionary = [...scope, 'quick-repeat', 3];
const reviewsUrl = '/api/v2/students/{student_id}/reviews';
const vocabularyUrl = '/api/v2/students/{student_id}/vocabulary';
const words = ['turn left', 'bridge', 'rain', 'storm', 'sun', 'wind'].map((term, i) => ({
  entry_id: i + 1,
  version: 1,
  meaning_version: 1,
  due_on: null,
  fresh: true,
  term,
  translation: 'Перевод ' + i,
  definition: 'Example definition ' + i,
  examples: ['Try to ' + term + '.'],
}));
const local = words.map((word) => ({ ...word, id: word.entry_id, aliases: [], archived: false }));
const success = { data: { correct: true, due_on: '2037-01-03' }, response: new Response() };
const wrong = { data: { correct: false, due_on: '2037-01-02' }, response: new Response() };
const button = (name: string) => screen.getByRole('button', { name });
const answer = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Ваш ответ' });

function mount(count = 2, seedDictionary = true) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const post = vi.spyOn(api, 'POST').mockResolvedValue(success);
  // A submitted word disappears even if the successful response is lost.
  const get = vi.spyOn(api, 'GET').mockImplementation(async (path) => ({
    data: {
      items: path === reviewsUrl ? words.slice(post.mock.calls.length, count) : local,
      next_cursor: null,
    },
    response: new Response(),
  }));
  if (!seedDictionary)
    get
      .mockResolvedValueOnce({
        data: {
          items: local.slice(0, 5).map((word) => ({ ...word, translation: '' })),
          next_cursor: 'following',
        },
        response: new Response(),
      })
      .mockResolvedValueOnce({
        data: { items: local.slice(5), next_cursor: null },
        response: new Response(),
      });
  client.setQueryData(queue, words.slice(0, count));
  if (seedDictionary) client.setQueryData(dictionary, local);
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <QuickWords student_id={3} mascot={<span>Панда</span>} />
      </Account.Provider>
    </QueryClientProvider>,
  );
  return { client, post, get };
}

it('finds a translated free card on the next page after five unfinished entries', async () => {
  const { get, post } = mount(0, false);
  await screen.findByText('Перевод 5');
  expect(get.mock.calls[1]?.[1]).toMatchObject({ params: { query: { cursor: 'following' } } });
  expect(screen.getByText('Слов пройдено · 0 из 1')).toBeTruthy();
  fireEvent.click(button('Показать ответ'));
  expect(screen.getByText('wind')).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
});

it('keeps distractors beyond the due queue but excludes unfinished words and accepted aliases', async () => {
  const { client, post } = mount(1);
  client.setQueryData(dictionary, [
    { ...local[0], aliases: ['bridge', 'definition'] },
    local[1],
    { ...local[2], translation: '' },
    local[3],
  ]);
  fireEvent.click(screen.getByText('Вписать ответ · Английский'));
  fireEvent.change(screen.getByLabelText('Режим'), { target: { value: 'definition' } });
  await screen.findByText('Для этого слова нет подходящей подсказки.');
  expect(screen.queryByText('Example definition 0')).toBeNull();
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(button('Вписать ответ'));
  fireEvent.click(button('Выбрать из вариантов'));
  expect(screen.getAllByRole('radio').map((input) => (input as HTMLInputElement).value)).toEqual([
    'storm',
    'turn left',
  ]);
});

it.each(['withdrawn', 'denied', 'changed'])(
  'discards a pending response when the word is %s',
  async (reason) => {
    const { post, get } = mount(1);
    post.mockRejectedValueOnce(new RequestError(0, 'offline', 'Нет сети'));
    get.mockImplementation(async (path) => {
      if (path === vocabularyUrl && reason === 'denied')
        throw new RequestError(403, 'denied', 'Нет доступа');
      const changed = reason === 'changed' && path === vocabularyUrl;
      return {
        data: { items: changed ? [{ ...local[0], version: 2 }] : [], next_cursor: null },
        response: new Response(),
      };
    });
    fireEvent.change(answer(), { target: { value: 'draft' } });
    fireEvent.click(button('Не знаю'));
    await screen.findByText(
      reason === 'denied' ? 'Нет доступа' : 'Слово изменилось или больше недоступно.',
    );
    expect(screen.queryByText('Перевод 0')).toBeNull();
    expect(screen.queryByDisplayValue('draft')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Повторить отправку' })).toBeNull();
    expect(post).toHaveBeenCalledTimes(1);
  },
);

it('keeps focus and progress through five written answers and closes to the dictionary', async () => {
  const { post } = mount(6);
  const keyboard = userEvent.setup();
  const dialog = screen.getByRole('dialog', { name: 'Тренировка слов' });
  expect(screen.getByText('Панда')).toBeTruthy();
  expect(screen.getByText('Напишите перевод на английском')).toBeTruthy();
  for (const [i, word] of words.slice(0, 5).entries()) {
    const progress = screen.getByRole<HTMLProgressElement>('progressbar', { name: 'По расписанию' });
    expect([progress.value, progress.max]).toEqual([i, 5]);
    expect(document.activeElement).toBe(answer());
    expect(answer().getAttribute('autocapitalize')).toBe('off');
    expect(answer().getAttribute('enterkeyhint')).toBe('done');
    await keyboard.keyboard(word.term + '{Enter}');
    expect(await screen.findByText('Верно · ' + word.term + ' — ' + word.translation)).toBeTruthy();
  }
  expect(screen.getByText('Повторение завершено. Слов пройдено · 5.')).toBeTruthy();
  expect(screen.queryByText('Перевод 5')).toBeNull();
  expect(post).toHaveBeenCalledTimes(5);
  expect(screen.getByRole('link', { name: 'Перейти в словарь' }).getAttribute('href')).toBe('#words');
  fireEvent(dialog, new Event('cancel', { cancelable: true }));
  expect(location.hash).toBe('#words');
});

it('masks a phrase without losing the draft, then repeats only accessible unchanged entries locally', async () => {
  const { post, client } = mount();
  fireEvent.change(answer(), { target: { value: 'turn' } });
  fireEvent.click(button('Подсказка'));
  expect(answer().value).toBe('turn');
  expect(document.activeElement).toBe(answer());
  expect(screen.getByText('t··· ····')).toBeTruthy();
  expect(screen.queryByText('turn left')).toBeNull();
  fireEvent.change(answer(), { target: { value: 'turn left' } });
  fireEvent.click(button('Проверить'));
  await screen.findByText('Верно с подсказкой · turn left — Перевод 0');
  expect(post.mock.calls[0]?.[1]).toMatchObject({ body: { answer: 'turn left', assisted: true } });
  post.mockResolvedValueOnce(wrong);
  fireEvent.click(button('Не знаю'));
  const again = await screen.findByRole('button', { name: 'Закрепить слова · 2' });
  expect(post.mock.calls[1]?.[1]).toMatchObject({ body: { answer: '', assisted: false, entry_id: 2 } });
  client.setQueryData([...scope, 'quick-repeat', 3], [local[0], { ...local[1], version: 2 }]);
  fireEvent.click(again);
  expect(screen.getByText('Изменённые и недоступные слова пропущены.')).toBeTruthy();
  expect(screen.getByText('Слов пройдено · 0 из 1')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Подсказка' })).toBeNull();
  fireEvent.change(answer(), { target: { value: 'turn left' } });
  fireEvent.click(button('Проверить'));
  await screen.findByText('Расписание осталось прежним.');
  expect(screen.getByText('Верно без подсказки · 1')).toBeTruthy();
  expect(post).toHaveBeenCalledTimes(2);
});

it.each(['', 'partial'])(
  'replays a lost skip with the original empty answer and command key (draft "%s")',
  async (draft) => {
    const { post, client, get } = mount(1);
    post.mockRejectedValueOnce(new RequestError(0, 'offline', 'Нет сети')).mockResolvedValueOnce(wrong);
    fireEvent.change(answer(), { target: { value: draft } });
    fireEvent.click(button('Не знаю'));
    await screen.findByText('Нет сети');
    expect(answer().value).toBe(draft);
    const retry = await screen.findByRole('button', { name: 'Повторить отправку' });
    expect(get).toHaveBeenCalledWith(reviewsUrl, expect.anything());
    expect(client.getQueryData(queue)).toEqual([]);
    expect(screen.queryByText(/План на сегодня выполнен/)).toBeNull();
    fireEvent.click(retry);
    await screen.findByText('Нужно повторить · 1');
    expect(post.mock.calls[0]?.[1]).toMatchObject({ body: { answer: '' } });
    expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
    fireEvent.click(button('Разобрать слово'));
    await screen.findByText('Try to turn left.');
    expect(button('Закрепить слова · 1')).toBeTruthy();
  },
);

it('keeps the submitted choice retry even when the remaining distractors disappear', async () => {
  const { post, get } = mount(1);
  post.mockRejectedValueOnce(new RequestError(0, 'offline', 'Нет сети'));
  get.mockImplementation(async (path) => ({
    data: { items: path === reviewsUrl ? [] : [local[0]], next_cursor: null },
    response: new Response(),
  }));
  fireEvent.click(button('Выбрать из вариантов'));
  fireEvent.click(screen.getByRole('radio', { name: 'turn left' }));
  fireEvent.click(button('Проверить'));
  const retry = await screen.findByRole('button', { name: 'Повторить отправку' });
  await waitFor(() => expect(screen.queryByRole('radio', { name: 'bridge' })).toBeNull());
  fireEvent.click(retry);
  await screen.findByText('Верно · turn left — Перевод 0');
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
});

it('opens notes only on request, drops a withdrawn example and starts a fresh queue', async () => {
  const { client, post, get } = mount(1);
  fireEvent.change(answer(), { target: { value: 'turn left' } });
  fireEvent.click(button('Проверить'));
  const notes = await screen.findByRole('button', { name: 'Разобрать слово' });
  expect(screen.queryByText('Try to turn left.')).toBeNull();
  fireEvent.click(notes);
  await screen.findByText('Try to turn left.');
  client.setQueryData(dictionary, local.slice(1));
  await screen.findByText('Слово изменилось или больше недоступно.');
  expect(screen.queryByText('Try to turn left.')).toBeNull();
  expect(screen.queryByText(/turn left — Перевод 0/)).toBeNull();
  get.mockResolvedValueOnce({
    data: { items: [words[1]], next_cursor: null },
    response: new Response(),
  });
  fireEvent.click(button('Новая тренировка'));
  await screen.findByText('Перевод 1');
  expect(screen.getByText('Слов пройдено · 0 из 1')).toBeTruthy();
  expect(post).toHaveBeenCalledTimes(1);
  expect(get.mock.calls.filter((call) => call[0] === reviewsUrl)).toHaveLength(2);
});

it('offers keyboard choices and reveals context and local pronunciation only on demand', async () => {
  const { post } = mount();
  fireEvent.click(button('Выбрать из вариантов'));
  expect(screen.getByText('Выберите ответ на английском')).toBeTruthy();
  expect(document.activeElement).toBe(screen.getAllByRole('radio')[0]);
  fireEvent.click(screen.getByRole('radio', { name: 'turn left' }));
  fireEvent.click(button('Проверить'));
  await waitFor(() =>
    expect(post.mock.calls[0]?.[1]).toMatchObject({ body: { mode: 'choice', answer: 'turn left' } }),
  );
  fireEvent.click(button('Показать ответ'));
  expect(screen.getByText('Try to bridge.')).toBeTruthy();
  expect(button('Озвучить «bridge»')).toBeTruthy();
  expect(button('Словарная справка')).toBeTruthy();
  expect(post).toHaveBeenCalledTimes(1);
});

it('does not expose a replacement after a free card is revealed and restarts locally', async () => {
  const { client, post } = mount(0);
  fireEvent.click(button('Показать ответ'));
  expect(screen.getByText('turn left')).toBeTruthy();
  client.setQueryData(dictionary, [local[1]]);
  await screen.findByText('Перевод 1');
  expect(screen.queryByText('bridge')).toBeNull();
  fireEvent.click(button('Показать ответ'));
  fireEvent.click(button('Завершить'));
  fireEvent.click(button('Повторить ещё раз'));
  expect(screen.getByText('Перевод 1')).toBeTruthy();
  expect(screen.queryByText('bridge')).toBeNull();
  expect(post).not.toHaveBeenCalled();
});
