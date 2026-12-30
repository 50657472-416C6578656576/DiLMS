import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError, type Read } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { Bookmark, Bookmarks } from './Progress';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function passage(fragment: string) {
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValue({ data: { id: 8, version: 0 }, response: new Response() });
  const client = new QueryClient();
  const component = (block_revision_id: number, prompt: string) => (
    <QueryClientProvider client={client}>
      <Bookmark student_id={3} source={{ block_revision_id, fragment: prompt }} />
    </QueryClientProvider>
  );
  const { rerender } = render(component(7, fragment));
  const open = screen.getByRole('button', { name: 'Выбрать фрагмент' });
  fireEvent.click(open);
  return {
    post,
    open,
    field: screen.getByLabelText<HTMLTextAreaElement>('Выбранный фрагмент'),
    save: screen.getByRole<HTMLButtonElement>('button', { name: 'Сохранить фрагмент' }),
    replace: (prompt: string) => rerender(component(12, prompt)),
  };
}

it('selects a phrase beyond the first 500 characters backwards and preserves punctuation and spacing', async () => {
  const phrase = 'After,  all\nthis!';
  const { open, post, field, save } = passage('A'.repeat(510) + ' ' + phrase + ' Next.');
  expect(post).not.toHaveBeenCalled();
  expect(field.value).toBe('');
  expect(save.disabled).toBe(true);
  const words = within(screen.getByRole('group', { name: 'Слова задания' }));
  fireEvent.click(words.getByRole('button', { name: 'this!' }));
  expect(field.value).toBe('this!');
  fireEvent.click(words.getByRole('button', { name: 'After,' }));
  expect(words.getAllByRole('button', { pressed: true }).map((node) => node.textContent)).toEqual([
    'After,',
    'all',
    'this!',
  ]);
  expect(field.value).toBe(phrase);
  fireEvent.click(save);
  fireEvent.click(open);
  expect(open.getAttribute('aria-expanded')).toBe('true');
  await screen.findByText(/Видно только вам/);
  expect(post).toHaveBeenCalledWith('/api/v2/bookmarks', {
    headers: { 'Idempotency-Key': expect.any(String) },
    body: { student_id: 3, block_revision_id: 7, fragment: phrase },
  });
  expect(open.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(open);
});

it('cancels selection without posting, returns focus and starts a fresh selection', () => {
  const { open, post } = passage('A short exercise');
  fireEvent.click(screen.getByRole('button', { name: 'short' }));
  fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(open);
  fireEvent.click(open);
  expect(screen.getByDisplayValue('A short exercise')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
  expect(post).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(open);
});

it('closes on an already saved excerpt without changing or assuming its visibility', async () => {
  const { open, post, save } = passage('A short exercise');
  post.mockRejectedValueOnce(new RequestError(409, 'bookmark.exists', 'Закладка уже существует'));
  fireEvent.click(save);
  await screen.findByText('Уже есть в «На потом».');
  expect(screen.queryByText(/Видно только вам/)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(open);
});

it('leaves focus in the next field when the learner moves on during a save', async () => {
  const { save } = passage('A short phrase');
  render(<input aria-label="Следующий ответ" />);
  fireEvent.click(save);
  const next = screen.getByLabelText('Следующий ответ');
  next.focus();
  await screen.findByText(/Видно только вам/);
  expect(document.activeElement).toBe(next);
});

it('rejects invented, empty and oversized text but accepts exactly 500 Unicode characters', async () => {
  const allowed = '🌱'.repeat(500);
  const { post, field, save } = passage(allowed + 'x');
  const edit = (value: string) => fireEvent.change(field, { target: { value } });
  edit('invented');
  expect(screen.getByRole('alert').textContent).toContain('совпадать');
  expect(save.disabled).toBe(true);
  edit('   ');
  expect(save.disabled).toBe(true);
  edit(allowed + 'x');
  expect(screen.getByRole('alert').textContent).toContain('500');
  expect(save.disabled).toBe(true);
  fireEvent.submit(save.closest('form')!);
  expect(post).not.toHaveBeenCalled();
  edit(allowed);
  fireEvent.click(save);
  await screen.findByText(/Видно только вам/);
  expect(post.mock.calls[0]?.[1]).toMatchObject({ body: { fragment: allowed } });
});

it('uses the newly selected words if the preceding save lost its response', async () => {
  const { post, field, save } = passage('A short exercise');
  post.mockRejectedValueOnce(new Error('Offline'));
  fireEvent.click(save);
  await screen.findByRole('button', { name: 'Повторить отправку' });
  fireEvent.click(screen.getByRole('button', { name: 'exercise' }));
  expect(field.value).toBe('exercise');
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить фрагмент' }));
  await screen.findByText(/Видно только вам/);
  expect(post.mock.calls[0]?.[1]).toMatchObject({ body: { fragment: 'A short exercise' } });
  expect(post.mock.calls[1]?.[1]).toMatchObject({ body: { fragment: 'exercise' } });
});

it('drops an old selection when the block revision changes and previews short prompts in full', () => {
  const { open, field, post, replace } = passage('A short exercise');
  expect(field.value).toBe('A short exercise');
  fireEvent.click(screen.getByRole('button', { name: 'short' }));
  expect(field.value).toBe('short');
  replace('New prompt');
  expect(open.isConnected).toBe(false);
  expect(screen.queryByLabelText('Выбранный фрагмент')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Выбрать фрагмент' }));
  expect(screen.getByDisplayValue('New prompt')).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
});

it('bookmarks a whole exercise in one click and opens a dialog only for an excerpt', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValue({ data: { id: 1, version: 0 }, response: new Response() });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Bookmark student_id={3} source={{ block_revision_id: 7, fragment: 'long '.repeat(120) }} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'На потом' }));
  await screen.findByText(/Видно только вам/);
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    body: { student_id: 3, block_revision_id: 7, fragment: '' },
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Выбрать фрагмент' }));
  expect(screen.getByRole('dialog', { name: 'Фрагмент задания' })).toBeTruthy();
});

it('saves a vocabulary entry in one click with no passage or length check', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Bookmark student_id={3} source={{ entry_id: 22 }} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'В закладки' }));
  await screen.findByText(/Видно только вам/);
  expect(post).toHaveBeenCalledWith('/api/v2/bookmarks', {
    headers: { 'Idempotency-Key': expect.any(String) },
    body: { student_id: 3, entry_id: 22, fragment: '' },
  });
  expect(screen.queryByLabelText('Выбранный фрагмент')).toBeNull();
  post.mockRejectedValueOnce(new RequestError(409, 'bookmark.exists', 'Закладка уже существует'));
  fireEvent.click(screen.getByRole('button', { name: 'В закладки' }));
  await screen.findByText('Уже есть в «На потом».');
  expect(screen.queryByText(/Видно только вам/)).toBeNull();
  post.mockRejectedValueOnce(new RequestError(409, 'bookmark.changed', 'Проверьте содержимое'));
  fireEvent.click(screen.getByRole('button', { name: 'В закладки' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Проверьте содержимое');
  expect(screen.queryByText('Уже есть в «На потом».')).toBeNull();
});

const student: Profile = {
  id: 2,
  role: 'student',
  student_id: 3,
  name: 'Student',
  timezone: 'UTC',
  version: 1,
  messenger_url: '',
};
const teacher: Profile = {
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
    timezone: 'UTC',
    duration: 60,
    version: 1,
    voice_minutes: 2,
    messenger_url: '',
    mascot: false,
  },
};
const word = {
  id: 9,
  version: 2,
  shared: false,
  fragment: 'wind — ветер',
  entry_id: 8,
  lesson_id: null,
  block_id: null,
  block_revision_id: null,
  source_version: 6,
};
function page(items: Read<'/api/v2/students/{student_id}/bookmarks'>['items']) {
  return { data: { items, teacher_id: teacher.id, next_cursor: null }, response: new Response() };
}
function listing(user: Profile) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Bookmarks student_id={3} />
      </Account.Provider>
    </QueryClientProvider>,
  );
}

it('shows confirmed visibility and shares only the reviewed version with the current teacher', async () => {
  vi.spyOn(api, 'GET')
    .mockResolvedValueOnce(page([word]))
    .mockResolvedValue(page([{ ...word, version: 3, shared: true }]));
  const patch = vi.spyOn(api, 'PATCH').mockResolvedValue({ data: {}, response: new Response() });
  listing(student);
  await screen.findByText('Только мне');
  expect(screen.getByRole('link', { name: 'К слову' }).getAttribute('href')).toBe('#words/3/8');
  fireEvent.click(screen.getByRole('button', { name: 'Обсудить с преподавателем' }));
  await screen.findByText('Видно преподавателю');
  expect(patch).toHaveBeenCalledWith('/api/v2/bookmarks/{bookmark_id}', {
    params: { path: { bookmark_id: word.id } },
    body: { expected_version: 2, shared: true, recipient_id: teacher.id, source_version: 6 },
  });
  expect(screen.queryByText('Только мне')).toBeNull();
  expect(screen.getByRole('button', { name: 'Отозвать доступ' })).toBeTruthy();
});

it('keeps hidden sources private and allows only revocation or confirmed deletion', async () => {
  vi.spyOn(api, 'GET')
    .mockResolvedValueOnce(page([{ id: 9, version: 3 }]))
    .mockResolvedValue(page([{ id: 9, version: 4 }]));
  const patch = vi.spyOn(api, 'PATCH').mockResolvedValue({ data: {}, response: new Response() });
  const remove = vi
    .spyOn(api, 'DELETE')
    .mockResolvedValue({ data: undefined, response: new Response() });
  listing(student);
  await screen.findByText('Источник недоступен');
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByText(/Видно преподавателю|Только мне|Обсудить с преподавателем/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Отозвать доступ' }));
  await screen.findByText('Доступ отозван');
  await screen.findByRole('button', { name: 'Отозвать доступ' });
  expect(patch).toHaveBeenCalledWith('/api/v2/bookmarks/{bookmark_id}', {
    params: { path: { bookmark_id: 9 } },
    body: { expected_version: 3, shared: false },
  });
  const button = screen.getByRole('button', { name: 'Удалить закладку' });
  fireEvent.click(button);
  fireEvent.click(screen.getByText('Отмена'));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(button);
  fireEvent.click(screen.getByText('Подтвердить'));
  expect(remove).toHaveBeenCalledWith('/api/v2/bookmarks/{bookmark_id}', {
    params: { path: { bookmark_id: 9 }, query: { expected_version: 4 } },
  });
});

it('links the teacher only to shared, available sources', async () => {
  vi.spyOn(api, 'GET').mockResolvedValue(
    page([
      { ...word, shared: true },
      {
        ...word,
        id: 13,
        entry_id: null,
        lesson_id: 4,
        block_id: 6,
        block_revision_id: 10,
        shared: true,
        fragment: 'Exercise',
        kind: 'open',
        lesson_title: 'At the airport',
        is_fragment: true,
      },
      { ...word, id: 11, fragment: 'Private' },
      { id: 12, version: 3 },
    ]),
  );
  listing(teacher);
  await screen.findByText(word.fragment);
  expect(screen.queryByText('Private')).toBeNull();
  expect(screen.queryByText('Источник недоступен')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Предложено к обсуждению' })).toBeTruthy();
  expect(screen.getAllByRole('button')).toEqual([
    screen.getByRole('button', { name: 'Обновить закладки' }),
  ]);
  expect(screen.getByText('Фрагмент · Свободный ответ · At the airport')).toBeTruthy();
  expect(screen.getByText('Слово')).toBeTruthy();
  expect(screen.getAllByRole('link')).toHaveLength(2);
  expect(screen.getByRole('link', { name: 'К заданию' }).getAttribute('href')).toBe('#lesson/4/6');
  expect(screen.getByRole('link', { name: 'К слову' }).getAttribute('href')).toBe('#words/3/8');
});

it('does not render a shared list addressed to a different teacher', async () => {
  vi.spyOn(api, 'GET').mockResolvedValue(page([{ ...word, shared: true }]));
  listing({ ...teacher, id: 8 });
  await screen.findByText('Закладки недоступны.');
  expect(screen.queryByText(word.fragment)).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
});

it('shows a whole exercise with lesson context and takes the pupil to that block', async () => {
  vi.spyOn(api, 'GET').mockResolvedValue(
    page([
      {
        ...word,
        entry_id: null,
        lesson_id: 4,
        block_id: 6,
        block_revision_id: 10,
        fragment: 'Describe the picture.',
        kind: 'voice',
        lesson_title: 'On holiday',
        is_fragment: false,
      },
    ]),
  );
  listing(student);
  await screen.findByText('Задание · Голос · On holiday');
  expect(screen.getByRole('link', { name: 'К заданию' }).getAttribute('href')).toBe('#lesson/4/6');
  expect(screen.queryByRole('link', { name: 'К слову' })).toBeNull();
});

it('hides stale shared text on refresh failure and retries without restoring revoked items', async () => {
  vi.spyOn(api, 'GET')
    .mockResolvedValueOnce(page([{ ...word, shared: true }]))
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValue(page([]));
  listing(teacher);
  await screen.findByText(word.fragment);
  fireEvent.click(screen.getByRole('button', { name: 'Обновить закладки' }));
  await screen.findByRole('alert');
  expect(screen.queryByText(word.fragment)).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Повторить запрос' }));
  await screen.findByText('Пока нет закладок для обсуждения.');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByText(word.fragment)).toBeNull();
});

it('removes a revoked bookmark while the teacher stays on the page', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  vi.spyOn(api, 'GET')
    .mockResolvedValueOnce(page([{ ...word, shared: true }]))
    .mockResolvedValue(page([]));
  listing(teacher);
  await screen.findByText(word.fragment);
  vi.advanceTimersByTime(5000);
  await screen.findByText('Пока нет закладок для обсуждения.');
  expect(screen.queryByText(word.fragment)).toBeNull();
});

it('withdraws the deletion question when the reviewed source changes', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  vi.spyOn(api, 'GET')
    .mockResolvedValueOnce(page([word]))
    .mockResolvedValue(page([{ ...word, fragment: 'wind — дуть', source_version: 7 }]));
  const remove = vi.spyOn(api, 'DELETE');
  listing(student);
  fireEvent.click(await screen.findByRole('button', { name: 'Удалить закладку' }));
  expect(screen.getByText(/Исходный материал сохранится/)).toBeTruthy();
  vi.advanceTimersByTime(5000);
  await screen.findByText('wind — дуть');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(remove).not.toHaveBeenCalled();
});

it.each([
  { ...student, student_id: 4 },
  { ...student, role: 'support' as const, student_id: null },
])('does not load another pupil’s bookmarks for $role', (user) => {
  const get = vi.spyOn(api, 'GET');
  listing(user);
  expect(screen.getByText('Закладки недоступны.')).toBeTruthy();
  expect(get).not.toHaveBeenCalled();
  expect(screen.queryByRole('button')).toBeNull();
});
