import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { hasUnsavedChanges } from '../../../shared/lib/navigation';
import { Words, type Entry } from './Words';

afterEach(cleanup);

const pupil: Profile = {
  id: 2,
  role: 'student',
  student_id: 3,
  name: 'Student',
  timezone: 'UTC',
  voice_minutes: 2,
  messenger_url: '',
  version: 1,
};
const teacher: Profile = {
  ...pupil,
  id: 1,
  role: 'teacher',
  student_id: null,
  name: 'Teacher',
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
const lesson = { id: 5, student_id: 3, version: 2, title: 'Plans', published: true };
const question = { id: 9, lesson_id: lesson.id, version: 1, phrase: 'Перенести встречу' };
const word: Entry = {
  id: 4,
  term: 'later',
  translation: 'позже',
  student_id: 3,
  lesson_id: null,
  topic: '',
  review: null,
  version: 1,
  meaning_version: 1,
  examples_version: 0,
  definition: '',
  aliases: [],
  examples: [],
  archived: false,
  own: true,
};
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

function mount(user: Profile, published = true) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  vi.spyOn(client, 'invalidateQueries').mockResolvedValue();
  const scope = [1, user.id, user.role];
  const words = [...scope, 'words', 3, false];
  const lessons = [...scope, 'word-lessons', 3];
  client.setQueryData(lessons, [{ ...lesson, published }]);
  client.setQueryData(words, { items: [], questions: [question] });
  client.setQueryData([...scope, 'words', 3, true], {
    items: [{ ...word, archived: true }],
    questions: [],
  });
  client.setQueryData([...scope, 'reviews', 3, false], []);
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Words student_id={3} />
      </Account.Provider>
    </QueryClientProvider>,
  );
  return { client, words, lessons };
}

it('lets the teacher keep a withdrawn answer for copying without retaining the pupil’s phrase', async () => {
  const { client, words } = mount(teacher);
  const post = vi.spyOn(api, 'POST');
  fireEvent.change(screen.getByLabelText('Как сказать по-английски'), {
    target: { value: 'reschedule' },
  });
  expect(button('Озвучить «reschedule»')).toBeTruthy();
  client.setQueryData(words, { items: [], questions: [] });
  const draft = await screen.findByLabelText<HTMLInputElement>('Несохранённый ответ');
  expect(draft.readOnly).toBe(true);
  expect(draft.value).toBe('reschedule');
  expect(screen.queryByText(question.phrase)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Ответить и сохранить' })).toBeNull();
  expect(hasUnsavedChanges()).toBe(true);
  fireEvent.click(button('Убрать ответ'));
  expect(screen.queryByDisplayValue('reschedule')).toBeNull();
  expect(hasUnsavedChanges()).toBe(false);
  expect(post).not.toHaveBeenCalled();
});

it('blocks a hidden lesson and requires review of changes before sending the same draft', async () => {
  const { client, words, lessons } = mount(teacher, false);
  const post = vi.spyOn(api, 'POST').mockResolvedValue({
    data: { id: 9, version: 2, entry_id: 4 },
    response: new Response(),
  });
  const input = screen.getByLabelText('Как сказать по-английски');
  fireEvent.change(input, { target: { value: 'reschedule' } });
  expect(screen.getByText('Ответ можно сохранить после публикации урока.')).toBeTruthy();
  expect(button('Ответить и сохранить').disabled).toBe(true);
  client.setQueryData(lessons, [{ ...lesson, version: 3 }]);
  await screen.findByText('Данные изменились');
  expect(screen.getByDisplayValue('reschedule')).toBe(input);
  expect(button('Ответить и сохранить').disabled).toBe(true);
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(button('Оставить мой вариант'));
  await act(async () => fireEvent.click(button('Ответить и сохранить')));
  expect(post).toHaveBeenCalledExactlyOnceWith('/api/v2/phrase-requests/{request_id}/resolutions', {
    params: { path: { request_id: question.id } },
    headers: { 'Idempotency-Key': expect.any(String) },
    body: { expected_version: 1, action: 'answer', term: 'reschedule', lesson_version: 3 },
  });
  client.setQueryData(words, { items: [], questions: [] });
  await waitFor(() => expect(screen.queryByText(question.phrase)).toBeNull());
  expect(screen.queryByLabelText('Несохранённый ответ')).toBeNull();
  expect(hasUnsavedChanges()).toBe(false);
});

it.each([teacher, pupil])(
  'only clears the active search after a successful restore for $role',
  async (user) => {
    const { client, words } = mount(user);
    const patch = vi
      .spyOn(api, 'PATCH')
      .mockRejectedValueOnce(new RequestError(409, 'changed', 'Слово изменилось'))
      .mockResolvedValueOnce({ data: word, response: new Response() });
    const search = screen.getByRole<HTMLInputElement>('searchbox');
    fireEvent.change(search, { target: { value: 'today' } });
    fireEvent.click(button('Архив'));
    fireEvent.click(button('Восстановить'));
    await screen.findByText('Слово изменилось');
    expect(search.value).toBe('today');
    await act(async () => fireEvent.click(button('Восстановить')));
    expect(patch).toHaveBeenCalledTimes(2);
    fireEvent.click(button('Активные'));
    client.setQueryData(words, { items: [word], questions: [] });
    await screen.findByRole('article', { name: word.term });
    expect(search.value).toBe('');
  },
);
