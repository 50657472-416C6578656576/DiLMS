import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Account, type Profile } from '../../../shared/api/queries';
import { api } from '../../../shared/api/client';
import { Dialog } from '../../../shared/ui/Dialog';
import { canLeave, hasUnsavedChanges } from '../../../shared/lib/navigation';
import { Words, type Entry, type Live } from './Words';

const pupil: Profile = {
  id: 2,
  role: 'student',
  student_id: 3,
  name: 'Pupil',
  timezone: 'UTC',
  version: 1,
  messenger_url: '',
  voice_minutes: 2,
};
const teacher: Profile = {
  id: 1,
  student_id: null,
  role: 'teacher',
  name: 'Teacher',
  version: 1,
  timezone: 'UTC',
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
const lesson = {
  id: 9,
  student_id: 3,
  material_id: 17,
  material_version: 6,
  version: 4,
  duration: 60,
  published: true,
  title: 'Weather',
  start: '2037-01-02T10:00:00Z',
  status: 'planned' as const,
  call_url: '',
};
const room: Extract<Live, { role: 'student' }> = {
  role: 'student',
  lesson,
  blocks: [],
  summary: '',
  classroom: { open: true, epoch: 1, relay: false, until: null },
};
const reviews: NonNullable<Entry['review']>[] = [
  { choices: 0, recognized: 0, written: 0, produced: 0, assisted: 0, due_on: '2037-01-02', recent: [] },
  {
    choices: 2,
    recognized: 1,
    written: 2,
    produced: 1,
    assisted: 1,
    due_on: '2037-01-02',
    recent: ['wrong', 'correct', 'correct', 'assisted'],
  },
  {
    choices: 1,
    recognized: 1,
    written: 2,
    produced: 2,
    assisted: 0,
    due_on: '2037-01-05',
    recent: ['correct', 'correct', 'correct'],
  },
];
const entries: Entry[] = ['rain', 'storm', 'sun'].map((term, i) => ({
  id: i + 1,
  review: reviews[i]!,
  student_id: 3,
  term,
  translation: ['дождь', 'буря', 'солнце'][i]!,
  aliases: [],
  topic: 'Weather',
  examples: ['I see ' + term + '.'],
  version: 1,
  meaning_version: 1,
  examples_version: 1,
  definition: '',
  archived: false,
  own: true,
  lesson_id: null,
}));
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount(user: Profile = pupil, inLesson = false) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  vi.spyOn(client, 'invalidateQueries').mockResolvedValue();
  const post = vi.spyOn(api, 'POST');
  const scope = [1, user.id, user.role];
  const wordsKey = [...scope, 'words', 3, false];
  const reviewsKey = [...scope, 'reviews', 3, false];
  client.setQueryData(wordsKey, { items: entries, questions: [] });
  client.setQueryData(
    reviewsKey,
    entries
      .slice(0, 2)
      .map((word, i) => ({ ...word, entry_id: word.id, fresh: !i, due_on: '2037-01-02' })),
    { updatedAt: Date.parse('2037-01-02T10:00:00Z') },
  );
  client.setQueryData(
    [...scope, 'word-lessons', 3],
    [
      lesson,
      { ...lesson, id: 10, published: false, title: 'Draft' },
      { ...lesson, id: 11, student_id: 99, title: 'Other pupil' },
    ],
  );
  const view = (open: boolean, currentRoom = room) => (
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        {inLesson ? (
          <Dialog title="Словарь" variant="drawer" preserve open={open} onClose={() => {}}>
            <Words student_id={3} room={currentRoom} active={open} />
          </Dialog>
        ) : (
          <Words student_id={3} />
        )}
      </Account.Provider>
    </QueryClientProvider>
  );
  const { rerender } = render(view(true));
  return {
    post,
    client,
    wordsKey,
    reviewsKey,
    drawer: (open: boolean, currentRoom = room) => rerender(view(open, currentRoom)),
  };
}

it.each([false, true])(
  'preserves the typed review, help and mode when reopened (lesson=%s)',
  async (inLesson) => {
    const { post, drawer } = mount(pupil, inLesson);
    post.mockResolvedValue({ data: { correct: true, due_on: '2037-01-03' }, response: new Response() });
    expect(screen.getByText('Новых · 1')).toBeTruthy();
    expect(screen.getByText('К повторению · 1')).toBeTruthy();
    expect(screen.getByText('Позже · 1')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Ваш ответ' })).toBeNull();
    const start = screen.getByRole('button', { name: 'Повторить слова' });
    start.focus();
    fireEvent.click(start);
    const dialog = screen.getByRole('dialog', { name: 'Тренировка слов' });
    fireEvent.click(within(dialog).getByText('Вписать ответ · Английский'));
    fireEvent.change(within(dialog).getByLabelText('Режим'), { target: { value: 'context' } });
    const input = within(dialog).getByRole('textbox', { name: 'Ваш ответ' });
    fireEvent.change(input, { target: { value: 'rai' } });
    fireEvent.click(within(dialog).getByText('Показать ответ'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Закрыть' }));
    expect(document.activeElement).toBe(start);
    if (inLesson) {
      drawer(false);
      drawer(true);
    }
    fireEvent.click(start);
    expect(within(dialog).getByDisplayValue('rai')).toBe(input);
    expect(within(dialog).getByText('В контексте · Английский')).toBeTruthy();
    expect(within(dialog).getByText('rain')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Проверить' }));
    await within(dialog).findByText('Слов пройдено · 1 из 2');
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      body: {
        entry_id: 1,
        mode: 'context',
        direction: 'en',
        answer: 'rai',
        example_index: 0,
        assisted: true,
      },
    });
  },
);

it.each([pupil, teacher])(
  'keeps unscheduled practice local for $role and limits it to the filtered list',
  async (user) => {
    const { post } = mount(user);
    const preview = user.role === 'teacher';
    if (preview) expect(screen.queryByRole('button', { name: 'Повторить слова' })).toBeNull();
    else expect(screen.queryByRole('button', { name: 'Составить задания' })).toBeNull();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'storm' } });
    const name = preview ? 'Предпросмотр тренировки' : 'Свободная тренировка';
    click(name);
    const active = within(screen.getByRole('dialog', { name }));
    expect(active.getByText('Слов пройдено · 0 из 1')).toBeTruthy();
    fireEvent.change(active.getByLabelText('Ваш ответ'), { target: { value: 'Storm' } });
    fireEvent.click(active.getByRole('button', { name: 'Закрыть' }));
    click(name);
    expect(active.getByDisplayValue('Storm')).toBeTruthy();
    fireEvent.click(active.getByRole('button', { name: 'Проверить' }));
    await active.findByText('Верно без подсказки · 1');
    expect(post).not.toHaveBeenCalled();
  },
);

it('limits the teacher to eligible lessons and only issues the exact reviewed batch after confirmation', async () => {
  const { post } = mount(teacher);
  vi.spyOn(api, 'GET').mockResolvedValue({
    data: { role: 'teacher', lesson },
    response: new Response(),
  });
  const confirmed = [{ prompt: 'The ___ is heavy.', accepted: ['rain'] }];
  post
    .mockResolvedValueOnce({ data: { preview: confirmed }, response: new Response() })
    .mockResolvedValueOnce({
      data: { created: 1, lesson_id: 9 },
      response: new Response(),
    });
  click('Составить задания');
  const dialog = within(screen.getByRole('dialog', { name: 'Упражнения из слов' }));
  const select = dialog.getByLabelText<HTMLSelectElement>('Урок');
  expect([...select.options].map((item) => item.value)).toEqual(['', '9']);
  fireEvent.change(select, { target: { value: '9' } });
  fireEvent.change(dialog.getByLabelText('Срок'), { target: { value: '2037-02-01' } });
  fireEvent.click(dialog.getByRole('checkbox', { name: /rain/ }));
  fireEvent.click(dialog.getByRole('button', { name: 'Предпросмотр упражнений' }));
  const accept = await dialog.findByRole('button', { name: 'Подтвердить выдачу' });
  expect(post).toHaveBeenCalledOnce();
  const body = {
    lesson_id: 9,
    lesson_version: 4,
    student_id: 3,
    material_id: 17,
    expected_version: 6,
    words: [{ id: 1, version: 1 }],
    source: 'translation',
    target: 'homework',
    due: '2037-02-01',
  };
  expect(post).toHaveBeenCalledWith('/api/v2/vocabulary/exercise-previews', { body });
  fireEvent.click(accept);
  await dialog.findByText(/Добавлено упражнений/);
  expect(document.activeElement).toBe(dialog.getByRole('group', { name: 'Результат выдачи' }));
  expect(hasUnsavedChanges()).toBe(false);
  fireEvent.click(dialog.getByRole('button', { name: 'Закрыть' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(post).toHaveBeenLastCalledWith('/api/v2/vocabulary/exercise-batches', {
    body: { ...body, confirmed },
    headers: { 'Idempotency-Key': expect.any(String) },
  });
});

it('protects the preview and the restored selection from Escape, outside clicks and navigation', async () => {
  const { post } = mount(teacher);
  vi.spyOn(api, 'GET').mockResolvedValue({
    data: { role: 'teacher', lesson },
    response: new Response(),
  });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  post.mockResolvedValue({
    data: { preview: [{ prompt: 'The ___ is heavy.', accepted: ['rain'] }] },
    response: new Response(),
  });
  click('Составить задания');
  const panel = screen.getByRole('dialog', { name: 'Упражнения из слов' });
  const dialog = within(panel);
  const close = () => fireEvent(panel, new Event('cancel', { cancelable: true }));
  expect(hasUnsavedChanges()).toBe(false);
  fireEvent.click(dialog.getByRole('button', { name: 'Выбрать все' }));
  expect(hasUnsavedChanges()).toBe(true);
  close();
  click('Продолжить редактирование');
  expect(dialog.getAllByRole('checkbox', { checked: true })).toHaveLength(3);
  fireEvent.change(dialog.getByLabelText('Урок'), { target: { value: '9' } });
  fireEvent.change(dialog.getByLabelText('Срок'), { target: { value: '2037-02-01' } });
  panel.scrollTop = 650;
  fireEvent.click(dialog.getByRole('button', { name: 'Предпросмотр упражнений' }));
  const preview = await dialog.findByRole('group', { name: 'Предпросмотр упражнений' });
  expect(document.activeElement).toBe(preview);
  expect(panel.scrollTop).toBe(0);
  expect(canLeave()).toBe(false);
  expect(confirm).toHaveBeenCalledOnce();
  close();
  click('Продолжить редактирование');
  expect(dialog.getByText(/The ___ is heavy/)).toBeTruthy();
  expect(hasUnsavedChanges()).toBe(true);
  fireEvent.pointerDown(panel);
  fireEvent.click(panel);
  click('Продолжить редактирование');
  panel.scrollTop = 270;
  fireEvent.click(dialog.getByRole('button', { name: 'Изменить выбор' }));
  expect(panel.scrollTop).toBe(0);
  expect(dialog.getByLabelText<HTMLSelectElement>('Урок').value).toBe('9');
  expect(dialog.getByLabelText<HTMLInputElement>('Срок').value).toBe('2037-02-01');
  expect(dialog.getAllByRole('checkbox', { checked: true })).toHaveLength(3);
  expect(hasUnsavedChanges()).toBe(true);
  fireEvent.click(dialog.getByRole('button', { name: 'Закрыть' }));
  click('Закрыть без сохранения');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(canLeave()).toBe(true);
  expect(post).toHaveBeenCalledOnce();
});

it('also guards bulk selection without a field change and releases the warning after clearing it', () => {
  mount(teacher);
  click('Составить задания');
  const dialog = within(screen.getByRole('dialog', { name: 'Упражнения из слов' }));
  fireEvent.click(dialog.getByRole('button', { name: 'С ошибкой или подсказкой' }));
  expect(hasUnsavedChanges()).toBe(true);
  fireEvent.click(dialog.getByRole('checkbox', { name: /storm/ }));
  expect(hasUnsavedChanges()).toBe(false);
  fireEvent.click(dialog.getByRole('button', { name: 'Закрыть' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('rechecks the selected room and rejects changed words before a batch can be issued', async () => {
  const { post, client, wordsKey } = mount(teacher);
  vi.spyOn(api, 'GET')
    .mockResolvedValueOnce({
      data: { role: 'teacher', lesson: { ...lesson, student_id: 99 } },
      response: new Response(),
    })
    .mockResolvedValue({ data: { role: 'teacher', lesson }, response: new Response() });
  post.mockResolvedValue({
    data: { preview: [{ prompt: 'A ___', accepted: ['rain'] }] },
    response: new Response(),
  });
  click('Составить задания');
  const dialog = within(screen.getByRole('dialog', { name: 'Упражнения из слов' }));
  fireEvent.change(dialog.getByLabelText('Куда добавить'), { target: { value: 'warmup' } });
  fireEvent.change(dialog.getByLabelText('Урок'), { target: { value: '9' } });
  fireEvent.click(dialog.getByRole('checkbox', { name: /rain/ }));
  fireEvent.click(dialog.getByRole('button', { name: 'Предпросмотр упражнений' }));
  await dialog.findByText(/Урок изменился/);
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'Предпросмотр упражнений' }));
  const confirm = await dialog.findByRole('button', { name: 'Подтвердить выдачу' });
  expect(post.mock.calls[0]?.[1]).toMatchObject({ body: { target: 'warmup', due: null } });
  await act(async () => {
    client.setQueryData(wordsKey, { items: [{ ...entries[0], version: 2 }], questions: [] });
  });
  await dialog.findByText(/Урок или слова изменились/);
  fireEvent.click(confirm);
  await dialog.findByText('Проверьте урок и слова заново.');
  expect(post).toHaveBeenCalledOnce();
});

it.each([teacher, pupil])(
  'shows weighted scores and chronological outcomes for the selected words ($role)',
  async (user) => {
    const { client, wordsKey } = mount(user);
    await act(async () => {
      client.setQueryData(wordsKey, { items: [...entries].reverse(), questions: [] });
    });
    await screen.findByText('sun');
    click('Статистика');
    const dialog = within(screen.getByRole('dialog', { name: 'Статистика слов' }));
    expect(dialog.getByText('67%')).toBeTruthy();
    expect(dialog.getByText('2 из 3')).toBeTruthy();
    expect(dialog.getByText('75%')).toBeTruthy();
    expect(dialog.getByText('3 из 4')).toBeTruthy();
    expect(dialog.getByText(/С подсказкой · 1/)).toBeTruthy();
    const lines = dialog.getAllByRole('listitem');
    expect(lines).toHaveLength(2);
    expect(within(lines[0]!).getByText('storm')).toBeTruthy();
    expect(
      within(lines[0]!)
        .getAllByRole('img')
        .map((item) => item.getAttribute('aria-label')),
    ).toEqual(['Ошибка', 'Самостоятельно', 'Самостоятельно', 'С подсказкой']);
    expect(lines[1]?.querySelector('time')?.dateTime).toBe('2037-01-05');
    fireEvent.click(dialog.getByRole('button', { name: 'Закрыть' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'sun' } });
    click('Статистика');
    const filtered = within(screen.getByRole('dialog', { name: 'Статистика слов' }));
    expect(filtered.getAllByText('100%')).toHaveLength(2);
    expect(filtered.queryByText('storm')).toBeNull();
  },
);

it('filters the scheduled and free rounds by the latest outcome, excluding new words and corrected mistakes', async () => {
  const { client, wordsKey } = mount();
  const items = entries.map((word, i) =>
    i === 0
      ? {
          ...word,
          term: 'corrected rain',
          review: { ...reviews[0], written: 2, produced: 1, recent: ['wrong', 'correct'] },
        }
      : word,
  );
  await act(async () => {
    client.setQueryData(wordsKey, { items, questions: [] });
  });
  await screen.findByRole('heading', { name: 'corrected rain' });
  fireEvent.click(screen.getByRole('checkbox', { name: 'С ошибкой или подсказкой' }));
  expect(screen.getByRole('heading', { name: 'Слова · 1 из 3' })).toBeTruthy();
  expect(screen.getByText('Новых · 0')).toBeTruthy();
  expect(screen.getByText('К повторению · 1')).toBeTruthy();
  for (const [action, title] of [
    ['Повторить слова', 'Тренировка слов'],
    ['Свободная тренировка', 'Свободная тренировка'],
  ] as const) {
    click(action);
    const dialog = within(screen.getByRole('dialog', { name: title }));
    expect(dialog.getByText('буря')).toBeTruthy();
    expect(dialog.getByText('Слов пройдено · 0 из 1')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Закрыть' }));
  }
  click('Все слова');
  expect(screen.getByRole('heading', { name: 'Слова · 3' })).toBeTruthy();
  click('Свободная тренировка');
  const all = within(screen.getByRole('dialog', { name: 'Свободная тренировка' }));
  expect(all.getByText('Слов пройдено · 0 из 3')).toBeTruthy();
});

it('keeps the in-progress answer when the previous word leaves the problem list', async () => {
  const { client, wordsKey, post } = mount();
  post.mockResolvedValue({ data: { correct: true, due_on: '2037-01-03' }, response: new Response() });
  const first = { ...entries[0], review: { ...reviews[0], written: 1, recent: ['wrong'] } };
  await act(async () => {
    client.setQueryData(wordsKey, { items: [first, entries[1]], questions: [] });
  });
  await screen.findByRole('heading', { name: 'Слова · 2' });
  fireEvent.click(screen.getByRole('checkbox', { name: 'С ошибкой или подсказкой' }));
  click('Повторить слова');
  const dialog = within(screen.getByRole('dialog', { name: 'Тренировка слов' }));
  fireEvent.change(dialog.getByLabelText('Ваш ответ'), { target: { value: 'rain' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Проверить' }));
  await dialog.findByText('Слов пройдено · 1 из 2');
  const input = dialog.getByLabelText('Ваш ответ');
  fireEvent.change(input, { target: { value: 'sto' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Закрыть' }));
  await act(async () => {
    client.setQueryData(wordsKey, {
      items: [
        { ...first, review: { ...first.review, written: 2, produced: 1, recent: ['wrong', 'correct'] } },
        entries[1],
      ],
      questions: [],
    });
  });
  await screen.findByRole('heading', { name: 'Слова · 1 из 2' });
  click('Повторить слова');
  expect(dialog.getByDisplayValue('sto')).toBe(input);
  expect(dialog.getByText('Слов пройдено · 1 из 2')).toBeTruthy();
});

it('only shows a known next date in the selected vocabulary and never invents scores or missing schedules', async () => {
  const { client, wordsKey, reviewsKey } = mount();
  const items = entries.map((word, i) =>
    i === 0
      ? { ...word, review: null }
      : i === 1
        ? { ...word, review: { ...word.review!, due_on: '2037-01-09' } }
        : word,
  );
  await act(async () => {
    client.setQueryData(wordsKey, { items, questions: [] });
    client.setQueryData(reviewsKey, [], { updatedAt: Date.parse('2037-01-02T10:00:00Z') });
  });
  const next = await screen.findByText(/Следующее повторение/);
  expect(next.querySelector('time')?.dateTime).toBe('2037-01-05');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'storm' } });
  expect(next.querySelector('time')?.dateTime).toBe('2037-01-09');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'rain' } });
  expect(screen.queryByText(/Следующее повторение/)).toBeNull();
  click('Статистика');
  const dialog = within(screen.getByRole('dialog', { name: 'Статистика слов' }));
  expect(dialog.getAllByText('Пока нет попыток')).toHaveLength(2);
  expect(dialog.queryByText(/%/)).toBeNull();
  expect(dialog.queryByRole('listitem')).toBeNull();
});

it('preselects only available problem words for teachers and respects search and the 20-word cap', async () => {
  const { client, wordsKey } = mount(teacher);
  const items = Array.from({ length: 22 }, (_, index) => ({
    ...entries[1]!,
    term: 'problem ' + index,
    id: index + 10,
    review: { ...reviews[1]!, recent: ['wrong'] },
  }));
  await act(async () => {
    client.setQueryData(wordsKey, {
      items: [
        { ...entries[2], term: 'problem solved' },
        ...items,
        entries[0],
        { ...entries[1], term: 'problem private', lesson_id: 10 },
      ],
      questions: [],
    });
  });
  await screen.findByRole('heading', { name: 'problem 0' });
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'problem' } });
  click('Составить задания');
  const dialog = within(screen.getByRole('dialog', { name: 'Упражнения из слов' }));
  expect(dialog.getAllByRole('checkbox')).toHaveLength(23);
  expect(dialog.queryByRole('checkbox', { name: /problem private/ })).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: 'С ошибкой или подсказкой' }));
  expect(dialog.getAllByRole('checkbox', { checked: true })).toHaveLength(20);
  expect(dialog.getByRole('checkbox', { name: /problem solved/, checked: false })).toBeTruthy();
  expect(dialog.getByText('Выбрано слов · 20 из 20')).toBeTruthy();
});

it.each([teacher, pupil])(
  'keeps the edited example and new word outside filters and across the archive for $role',
  async (user) => {
    const { client, post } = mount(user);
    post.mockResolvedValue({ data: { items: [] }, response: new Response() });
    const patch = vi.spyOn(api, 'PATCH');
    const get = vi.spyOn(api, 'GET').mockResolvedValue({
      data: {
        items: [{ ...entries[0], id: 5, archived: true, term: 'cloud' }],
        questions: [],
        next_cursor: null,
        questions_cursor: null,
      },
      response: new Response(),
    });
    const card = within(screen.getByRole('heading', { name: 'rain' }).closest('article')!);
    fireEvent.click(card.getByRole('button', { name: 'Изменить примеры' }));
    const examples = card.getByLabelText('Примеры по одному на строку');
    fireEvent.change(examples, { target: { value: 'My unfinished example.' } });
    const details = screen.getByText('Добавить слово');
    fireEvent.click(details);
    const newWord = within(details.closest('details')!).getByLabelText('Слово или фраза');
    fireEvent.change(newWord, { target: { value: 'water' } });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'storm' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'С ошибкой или подсказкой' }));
    expect(card.getByText(/видимым вне подборки/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Слова · 1 из 3' })).toBeTruthy();
    expect(card.getByDisplayValue('My unfinished example.')).toBe(examples);
    const action = user.role === 'teacher' ? 'Предпросмотр тренировки' : 'Свободная тренировка';
    click(action);
    const practice = within(screen.getByRole('dialog', { name: action }));
    expect(practice.getByText('буря')).toBeTruthy();
    expect(practice.getByText('Слов пройдено · 0 из 1')).toBeTruthy();
    fireEvent.click(practice.getByRole('button', { name: 'Закрыть' }));
    expect(get).not.toHaveBeenCalled();
    click('Архив');
    const archive = within(screen.getByRole('dialog', { name: 'Архив слов' }));
    await archive.findByRole('heading', { name: 'cloud' });
    expect(get).toHaveBeenCalledWith(
      '/api/v2/students/{student_id}/vocabulary',
      expect.objectContaining({ params: { path: { student_id: 3 }, query: { archived: true } } }),
    );
    fireEvent.change(archive.getByRole('searchbox'), { target: { value: 'none' } });
    expect(archive.queryByRole('heading', { name: 'cloud' })).toBeNull();
    fireEvent.click(archive.getByRole('button', { name: 'Активные' }));
    expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('storm');
    click('Все слова');
    expect(screen.getByDisplayValue('water')).toBe(newWord);
    expect(card.getByDisplayValue('My unfinished example.')).toBe(examples);
    expect(card.queryByText(/вне подборки/)).toBeNull();
    fireEvent.click(card.getByRole('button', { name: 'В архив' }));
    const confirm = within(screen.getByRole('dialog', { name: 'Подтвердите действие' }));
    expect(confirm.getByText(/несохранённые изменения/)).toBeTruthy();
    fireEvent.click(confirm.getByRole('button', { name: 'Отмена' }));
    expect(card.getByDisplayValue('My unfinished example.')).toBe(examples);
    for (const call of post.mock.calls) {
      expect(call).toEqual(['/api/v2/lexicon/lookups', { body: { term: 'water', external: false } }]);
    }
    expect(patch).not.toHaveBeenCalled();
    expect(client.invalidateQueries).not.toHaveBeenCalled();
  },
);

it('combines lesson, topic, missing examples and missing definition with the scheduled selection', async () => {
  const { client, wordsKey } = mount();
  const items = [
    { ...entries[0], lesson_id: 9, examples: [], definition: 'Precipitation.' },
    { ...entries[1], lesson_id: 9, examples: [], topic: 'Sky' },
    { ...entries[2], lesson_id: null },
  ];
  await act(async () => {
    client.setQueryData(wordsKey, { items, questions: [] });
  });
  const byLesson = screen.getByRole('combobox', { name: 'Фильтр по уроку' });
  await within(byLesson).findByRole('option', { name: 'Weather' });
  expect(within(byLesson).queryByRole('option', { name: 'Draft' })).toBeNull();
  fireEvent.change(byLesson, { target: { value: '9' } });
  expect(screen.getByRole('heading', { name: 'Слова · 2 из 3' })).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Без примеров' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Без определения' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Фильтр по теме' }), {
    target: { value: 'sky' },
  });
  expect(screen.getByRole('heading', { name: 'Слова · 1 из 3' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'storm' })).toBeTruthy();
  expect(screen.getByText('Новых · 0')).toBeTruthy();
  expect(screen.getByText('К повторению · 1')).toBeTruthy();
  click('Все слова');
  fireEvent.change(byLesson, { target: { value: 'null' } });
  expect(screen.getByRole('heading', { name: 'sun' })).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Без примеров' }));
  expect(screen.getByText('Нет слов в этой подборке.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Повторить слова' })).toBeNull();
});

it('restores only the pupil’s own archived word through its versioned action', async () => {
  const { client } = mount();
  client.setQueryData([1, pupil.id, pupil.role, 'words', 3, true], {
    items: [
      { ...entries[0], id: 7, version: 4, archived: true },
      { ...entries[1], id: 8, own: false, archived: true },
    ],
    questions: [],
  });
  const patch = vi
    .spyOn(api, 'PATCH')
    .mockResolvedValue({ data: { ...entries[0]!, id: 7, version: 5 }, response: new Response() });
  click('Архив');
  const dialog = within(screen.getByRole('dialog', { name: 'Архив слов' }));
  expect(
    dialog.queryByRole('button', { name: /Изменить|Добавить пример|Добавить определение/ }),
  ).toBeNull();
  const restore = dialog.getByRole('button', { name: 'Восстановить' });
  expect(restore.closest('article')?.getAttribute('data-entry-id')).toBe('7');
  await act(async () => {
    fireEvent.click(restore);
  });
  expect(patch).toHaveBeenCalledWith('/api/v2/vocabulary/entries/{entry_id}', {
    params: { path: { entry_id: 7 } },
    body: { expected_version: 4, archived: false },
  });
});

it('shows the source and all matching examples without looking up terms in the background', async () => {
  const { client, wordsKey, post } = mount();
  const rain = {
    ...entries[0],
    lesson_id: 9,
    own: false,
    aliases: ['rainfall'],
    definition: 'Water from clouds.',
    examples: ['It rains.', 'Heavy rain.', 'Rain all night.'],
  };
  await act(async () => {
    client.setQueryData(wordsKey, { items: [rain, entries[1]], questions: [] });
  });
  const card = within(screen.getByRole('article', { name: 'rain' }));
  await card.findByText('От преподавателя');
  expect(card.getByText('rainfall')).toBeTruthy();
  expect(card.getByRole('link', { name: 'К уроку · Weather' }).getAttribute('href')).toBe('#lesson/9');
  expect(card.getByRole('button', { name: 'Словарная справка' }).getAttribute('aria-expanded')).toBe(
    'false',
  );
  expect(card.getByRole('button', { name: 'Озвучить «rain»' })).toBeTruthy();
  expect(card.queryByRole('button', { name: /Изменить слово|В архив/ })).toBeNull();
  expect(card.getByText('Ещё примеры · 1').closest('details')?.open).toBe(false);
  expect(card.getByText('Ещё примеры · 1').closest('[lang]')?.getAttribute('lang')).toBe('ru');
  const search = screen.getByRole('searchbox', { name: 'Поиск по словарю' });
  for (const text of ['rainfall', 'water from', 'ALL    NIGHT']) {
    fireEvent.change(search, { target: { value: text } });
    expect(screen.getByRole('heading', { name: 'Слова · 1 из 2' })).toBeTruthy();
    expect(card.getByText('Rain all night.').closest('details')).toBeNull();
  }
  expect(post).not.toHaveBeenCalled();
});

it('limits a pupil’s edits of a teacher entry to one versioned field and keeps a conflicting draft', async () => {
  const { client, wordsKey, post } = mount();
  const rain = { ...entries[0]!, own: false, version: 3 };
  const patch = vi.spyOn(api, 'PATCH').mockResolvedValue({ data: rain, response: new Response() });
  await act(async () => {
    client.setQueryData(wordsKey, { items: [rain], questions: [] });
  });
  const card = within(screen.getByRole('article', { name: 'rain' }));
  await card.findByText('От преподавателя');
  const edit = card.getByRole('button', { name: 'Изменить примеры' });
  fireEvent.click(edit);
  const examples = card.getByLabelText<HTMLTextAreaElement>('Примеры по одному на строку');
  expect(document.activeElement).toBe(examples);
  fireEvent.change(examples, { target: { value: 'My rain.\n\n Heavy rain. ' } });
  await act(async () => {
    client.setQueryData(wordsKey, {
      items: [{ ...rain, version: 4, definition: 'New definition.' }],
      questions: [],
    });
  });
  await card.findByText('Данные изменились');
  expect(card.getByLabelText('Примеры по одному на строку')).toBe(examples);
  expect(examples.value).toBe('My rain.\n\n Heavy rain. ');
  expect(card.getByRole<HTMLButtonElement>('button', { name: 'Сохранить примеры' }).disabled).toBe(true);
  click('Оставить мой вариант');
  expect(patch).not.toHaveBeenCalled();
  click('Сохранить примеры');
  await card.findByText('Изменения сохранены.');
  expect(patch).toHaveBeenCalledExactlyOnceWith('/api/v2/vocabulary/entries/{entry_id}', {
    params: { path: { entry_id: 1 } },
    body: { expected_version: 4, examples: ['My rain.', 'Heavy rain.'] },
  });
  expect(document.activeElement).toBe(edit);
  fireEvent.click(card.getByRole('button', { name: 'Изменить определение' }));
  fireEvent.change(card.getByLabelText('Определение'), { target: { value: 'From clouds.' } });
  click('Сохранить определение');
  await card.findByText('Изменения сохранены.');
  expect(patch).toHaveBeenLastCalledWith('/api/v2/vocabulary/entries/{entry_id}', {
    params: { path: { entry_id: 1 } },
    body: { expected_version: 4, definition: 'From clouds.' },
  });
  expect(post).not.toHaveBeenCalled();
});

it('only saves the meaning and accepted answers on explicit submission by the teacher', async () => {
  const { client, wordsKey, post } = mount(teacher);
  const rain = { ...entries[0]!, own: false, lesson_id: 10 };
  const patch = vi.spyOn(api, 'PATCH').mockResolvedValue({ data: rain, response: new Response() });
  post.mockResolvedValue({ data: { items: [] }, response: new Response() });
  await act(async () => {
    client.setQueryData(wordsKey, { items: [rain], questions: [] });
  });
  const card = within(screen.getByRole('article', { name: 'rain' }));
  await card.findByText('Скрыто до публикации');
  expect(card.getByText('Запись ученика')).toBeTruthy();
  fireEvent.click(card.getByRole('button', { name: 'Изменить слово' }));
  const term = card.getByLabelText('Слово или фраза');
  expect(document.activeElement).toBe(term);
  fireEvent.change(term, { target: { value: 'rainfall' } });
  fireEvent.change(card.getByLabelText('Другие формы по одной на строку'), {
    target: { value: 'rain' },
  });
  expect(card.getByRole('button', { name: 'Озвучить «rainfall»' })).toBeTruthy();
  expect(card.getAllByRole('button', { name: 'Словарная справка' })).toHaveLength(1);
  expect(patch).not.toHaveBeenCalled();
  click('Сохранить изменения');
  await card.findByText('Изменения сохранены.');
  expect(patch).toHaveBeenCalledExactlyOnceWith('/api/v2/vocabulary/entries/{entry_id}', {
    params: { path: { entry_id: 1 } },
    body: {
      expected_version: 1,
      term: 'rainfall',
      aliases: ['rain'],
      topic: 'Weather',
      translation: 'дождь',
    },
  });
});

it('preserves a folded question through the lesson drawer and requires review after a lesson change', async () => {
  const { post, drawer } = mount(pupil, true);
  post.mockResolvedValue({
    data: { id: 7, version: 1, lesson_id: 9, phrase: 'Сильный дождь' },
    response: new Response(),
  });
  const toggle = screen.getByText('Как это сказать?');
  fireEvent.click(toggle);
  const question = screen.getByLabelText('Фраза по-русски');
  fireEvent.change(question, { target: { value: 'Сильный дождь' } });
  fireEvent.click(toggle);
  expect(screen.getByText('Черновик вопроса')).toBeTruthy();
  drawer(false);
  drawer(true, { ...room, lesson: { ...lesson, version: 5, title: 'Storm' } });
  fireEvent.click(toggle);
  expect(screen.getByDisplayValue('Сильный дождь')).toBe(question);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Задать вопрос' }).disabled).toBe(true);
  expect(post).not.toHaveBeenCalled();
  click('Оставить мой вариант');
  click('Задать вопрос');
  await screen.findByText('Сохранено');
  expect(post).toHaveBeenCalledExactlyOnceWith('/api/v2/phrase-requests', {
    headers: { 'Idempotency-Key': expect.any(String) },
    body: { student_id: 3, lesson_id: 9, lesson_version: 5, phrase: 'Сильный дождь' },
  });
});

it.each([teacher, pupil])(
  'shows pending questions and the permitted resolution for $role',
  async (user) => {
    const { post, client, wordsKey } = mount(user);
    const answer = user.role === 'teacher';
    post.mockResolvedValue({
      data: { id: 7, version: 2, entry_id: answer ? 8 : null },
      response: new Response(),
    });
    vi.spyOn(api, 'GET').mockResolvedValue({
      data: lesson,
      response: new Response(),
    });
    await act(async () => {
      client.setQueryData(wordsKey, {
        items: entries,
        questions: [{ id: 7, version: 1, lesson_id: 9, phrase: 'Сильный дождь' }],
      });
    });
    await screen.findByText('Ждут ответа · 1');
    const row = within(screen.getByRole('listitem', { name: 'Сильный дождь' }));
    expect(row.getByText('Weather')).toBeTruthy();
    if (answer)
      fireEvent.change(row.getByLabelText('Как сказать по-английски'), {
        target: { value: 'heavy rain' },
      });
    else expect(row.queryByRole('textbox')).toBeNull();
    await act(async () => {
      click(answer ? 'Ответить и сохранить' : 'Отозвать вопрос');
    });
    expect(post).toHaveBeenCalledExactlyOnceWith('/api/v2/phrase-requests/{request_id}/resolutions', {
      headers: { 'Idempotency-Key': expect.any(String) },
      params: { path: { request_id: 7 } },
      body: {
        expected_version: 1,
        lesson_version: 4,
        action: answer ? 'answer' : 'withdraw',
        term: answer ? 'heavy rain' : null,
      },
    });
  },
);

it('keeps the expanded extras when folding a new word and attaches the confirmed lesson', async () => {
  const { post, drawer } = mount(pupil, true);
  post.mockResolvedValue({ data: { items: [] }, response: new Response() });
  const toggle = screen.getByText('Добавить слово');
  fireEvent.click(toggle);
  const fields = within(toggle.closest('details')!);
  const input = fields.getByLabelText('Слово или фраза');
  fireEvent.change(input, { target: { value: 'catch up' } });
  fireEvent.change(fields.getByLabelText('Перевод'), { target: { value: 'наверстать' } });
  fireEvent.change(fields.getByLabelText('Тема'), { target: { value: 'Работа' } });
  for (const name of ['Примеры', 'Определение', 'Варианты ответа'])
    fireEvent.click(fields.getByText(name, { selector: 'summary' }));
  fireEvent.change(fields.getByLabelText('Примеры по одному на строку'), {
    target: { value: 'Catch up.\nWe catch up.' },
  });
  fireEvent.change(fields.getByLabelText('Определение'), { target: { value: 'Reach the same level.' } });
  fireEvent.change(fields.getByLabelText('Другие формы по одной на строку'), {
    target: { value: 'overtake' },
  });
  fireEvent.click(toggle);
  expect(fields.getByText('Черновик')).toBeTruthy();
  drawer(false);
  drawer(true);
  fireEvent.click(toggle);
  expect(fields.getByDisplayValue('catch up')).toBe(input);
  expect(fields.getByLabelText('Определение').closest('details')?.open).toBe(true);
  expect(post).not.toHaveBeenCalledWith('/api/v2/students/{student_id}/vocabulary', expect.anything());
  click('Добавить');
  await fields.findByText('Сохранено');
  expect(post).toHaveBeenLastCalledWith('/api/v2/students/{student_id}/vocabulary', {
    headers: { 'Idempotency-Key': expect.any(String) },
    params: { path: { student_id: 3 } },
    body: {
      lesson_id: 9,
      lesson_version: 4,
      term: 'catch up',
      translation: 'наверстать',
      topic: 'Работа',
      aliases: ['overtake'],
      examples: ['Catch up.', 'We catch up.'],
      definition: 'Reach the same level.',
    },
  });
  expect(fields.getByLabelText<HTMLInputElement>('Слово или фраза').value).toBe('');
  expect(fields.queryByText('Черновик')).toBeNull();
  expect(hasUnsavedChanges()).toBe(false);
});

it('confirms dropping a filtered draft and returns focus to search when the card goes away', () => {
  mount();
  const patch = vi.spyOn(api, 'PATCH');
  const card = within(screen.getByRole('article', { name: 'rain' }));
  fireEvent.click(card.getByRole('button', { name: 'Добавить определение' }));
  fireEvent.change(card.getByLabelText('Определение'), { target: { value: 'A draft.' } });
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: 'storm' } });
  fireEvent.click(card.getByRole('button', { name: 'Отмена' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Подтвердите действие' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Отмена' }));
  expect(card.getByDisplayValue('A draft.')).toBeTruthy();
  fireEvent.click(card.getByRole('button', { name: 'Отмена' }));
  click('Подтвердить');
  expect(screen.queryByRole('article', { name: 'rain' })).toBeNull();
  expect(document.activeElement).toBe(search);
  expect(hasUnsavedChanges()).toBe(false);
  expect(patch).not.toHaveBeenCalled();
});

it('retains the complete phrase, topic and lesson title on the card and in the active filters', async () => {
  const { client, wordsKey } = mount(teacher);
  const term = 'come up with a practical solution to the problem';
  const topic = 'Рабочие встречи и подготовка предложения для заказчика';
  const title = 'Практическое занятие по английскому языку для профессионального общения';
  await act(async () => {
    client.setQueryData([1, teacher.id, teacher.role, 'word-lessons', 3], [{ ...lesson, title }]);
    client.setQueryData(wordsKey, {
      items: [{ ...entries[0], term, topic, lesson_id: lesson.id }],
      questions: [],
    });
  });
  const card = within(await screen.findByRole('article', { name: term }));
  expect(card.getByRole('heading', { name: term })).toBeTruthy();
  expect(card.getByText(topic)).toBeTruthy();
  expect(card.getByRole('link', { name: 'К уроку · ' + title })).toBeTruthy();
  for (const [name, text] of [
    ['Фильтр по теме', topic],
    ['Фильтр по уроку', title],
  ] as const) {
    const select = screen.getByRole('combobox', { name });
    const option = within(select).getByRole<HTMLOptionElement>('option', { name: text });
    fireEvent.change(select, { target: { value: option.value } });
    expect(select.title).toBe(text);
  }
  expect(card.getByRole('heading', { name: term })).toBeTruthy();
});

it('counts only scheduled words in the teacher’s selection and hides stale counts on an outage', async () => {
  const { client, wordsKey, reviewsKey, post } = mount(teacher);
  expect(screen.getByText('Новых · 1')).toBeTruthy();
  expect(screen.getByText('К повторению · 1')).toBeTruthy();
  expect(screen.getByText('Позже · 1')).toBeTruthy();
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: 'storm' } });
  expect(screen.getByText('Новых · 0')).toBeTruthy();
  expect(screen.getByText('К повторению · 1')).toBeTruthy();
  expect(screen.getByText('Позже · 0')).toBeTruthy();
  click('Все слова');
  await act(async () => {
    client.setQueryData(reviewsKey, []);
    client.setQueryData(wordsKey, {
      items: [entries[2], { ...entries[1], review: null, lesson_id: 10 }],
      questions: [],
    });
  });
  await screen.findByText('К повторению · 0');
  expect(screen.getByText('Новых · 0')).toBeTruthy();
  expect(screen.getByText('Позже · 1')).toBeTruthy();
  fireEvent.change(search, { target: { value: 'storm' } });
  expect(screen.queryByText(/Позже ·/)).toBeNull();
  click('Все слова');
  const get = vi.spyOn(api, 'GET').mockRejectedValue(new Error('offline'));
  await act(async () => {
    await client.refetchQueries({ queryKey: reviewsKey });
  });
  expect(get).toHaveBeenCalledOnce();
  expect(get).toHaveBeenCalledWith(
    '/api/v2/students/{student_id}/reviews',
    expect.objectContaining({ params: { path: { student_id: 3 }, query: {} } }),
  );
  await waitFor(() => expect(screen.queryAllByText(/Новых ·|К повторению ·|Позже ·/)).toHaveLength(0));
  expect(screen.getByText('Предпросмотр не изменит результаты ученика.')).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
});

it('does not request the review queue on opening the teacher’s lesson dictionary', () => {
  const get = vi.spyOn(api, 'GET');
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData([1, teacher.id, teacher.role, 'words', 3, false], {
    items: entries,
    questions: [{ id: 6, version: 1, phrase: 'Вернуться к вопросу', lesson_id: 17 }],
  });
  const emptyNote = { value: '', version: null };
  const teacherRoom: Live = {
    ...room,
    lesson,
    blocks: [],
    role: 'teacher',
    private_note: '',
    continuation: '',
    revision: '',
    outline: [],
    profile_progress: { continuation: emptyNote, revision: emptyNote },
  };
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user: teacher, generation: 1 }}>
        <Words student_id={3} room={teacherRoom} />
      </Account.Provider>
    </QueryClientProvider>,
  );
  expect(screen.getByRole('button', { name: 'Предпросмотр тренировки' })).toBeTruthy();
  expect(screen.getByText('Урок №17')).toBeTruthy();
  expect(screen.queryByText(/Новых ·|К повторению ·|Позже ·/)).toBeNull();
  expect(get).not.toHaveBeenCalled();
});

it('cancels delayed speech in a hidden drawer and active speech on starting a review', () => {
  const engine = Object.assign(new EventTarget(), {
    getVoices: vi.fn((): { lang: string; localService: boolean }[] => []),
    speak: vi.fn(),
    cancel: vi.fn(),
  });
  vi.stubGlobal('speechSynthesis', engine);
  vi.stubGlobal('SpeechSynthesisUtterance', class {});
  const { drawer } = mount(pupil, true);
  fireEvent.click(screen.getByText('Добавить слово'));
  fireEvent.change(screen.getByLabelText('Слово или фраза'), { target: { value: 'My draft' } });
  click('Озвучить «rain»');
  drawer(false);
  engine.getVoices.mockReturnValue([{ lang: 'en-US', localService: true }]);
  act(() => {
    engine.dispatchEvent(new Event('voiceschanged'));
  });
  expect(engine.speak).not.toHaveBeenCalled();
  drawer(true);
  expect(screen.getByDisplayValue('My draft')).toBeTruthy();
  click('Озвучить «rain»');
  expect(engine.speak).toHaveBeenCalledOnce();
  click('Повторить слова');
  expect(engine.cancel).toHaveBeenCalledOnce();
});
