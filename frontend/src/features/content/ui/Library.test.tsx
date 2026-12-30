import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../../shared/api/client';
import type { Template } from '../../../shared/api/library';
import { Account, type Profile } from '../../../shared/api/queries';
import { hasUnsavedChanges } from '../../../shared/lib/navigation';
import type { Teacher } from '../api';
import { Library } from './Library';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const user: Profile = {
  id: 1,
  student_id: null,
  role: 'teacher',
  name: 'Teacher',
  version: 1,
  timezone: 'Europe/Moscow',
  studio: {
    name: 'Sample',
    default_language: 'ru' as const,
    slogan: '',
    teacher: 'Teacher',
    timezone: 'UTC',
    duration: 60,
    version: 1,
    voice_minutes: 2,
    messenger_url: '',
    mascot: true,
  },
};
const room: Teacher = {
  role: 'teacher',
  lesson: {
    id: 5,
    student_id: 6,
    title: 'The museum',
    material_id: 7,
    version: 8,
    material_version: 9,
    call_url: '',
    start: '2027-01-01T10:00:00Z',
    duration: 60,
    status: 'planned',
    published: true,
  },
  blocks: [],
  summary: '',
  private_note: '',
  continuation: '',
  revision: '',
  outline: [],
  profile_progress: {
    continuation: { value: '', version: null },
    revision: { value: '', version: null },
  },
  classroom: { open: false, epoch: 0, relay: false, until: null },
};
const example: Template['blocks'][number] = {
  kind: 'text',
  prompt: 'First',
  skill: 'Reading',
  minutes: 2,
  hint: '',
  url: '',
  warmup: false,
};
const item: Template = {
  id: 10,
  version: 11,
  title: 'Travel',
  category: 'lesson',
  level: 'B1',
  folder: 'Spring',
  tags: ['City'],
  blocks: [example, { ...example, kind: 'open', prompt: 'Where?', minutes: 3 }],
};

function show(items: Template[], initial?: Teacher) {
  vi.spyOn(api, 'GET').mockResolvedValue({
    data: { items, next_cursor: null },
    response: new Response(),
  });
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  const client = new QueryClient();
  const view = (lesson?: Teacher) => (
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        {lesson ? <Library room={lesson} /> : <Library />}
      </Account.Provider>
    </QueryClientProvider>
  );
  const { rerender } = render(view(initial));
  return {
    post,
    update: (changes: Partial<Teacher['lesson']>) =>
      rerender(view({ ...room, lesson: { ...room.lesson, ...changes } })),
  };
}

it('combines exact filters with kind and skill search and keeps the open selection across a reset', async () => {
  show(
    [
      item,
      {
        ...item,
        id: 12,
        title: 'Paris',
        category: 'exercise',
        folder: 'Spring 2',
        level: 'B2',
        tags: ['City 2'],
        blocks: [example],
      },
    ],
    room,
  );
  const first = await screen.findByText('Travel');
  const other = screen.getByText('Paris').closest('details')!;
  expect(first.textContent).toContain('5 мин');
  fireEvent.click(first);
  const selected = screen.getByRole<HTMLInputElement>('checkbox', { name: /Where/ });
  fireEvent.click(selected);
  const search = screen.getByRole<HTMLInputElement>('searchbox');
  fireEvent.change(search, { target: { value: '  READING    свободный  ' } });
  expect(other.hidden).toBe(true);
  fireEvent.change(search, { target: { value: '' } });
  const summary = screen.getByText('Фильтры');
  fireEvent.click(summary);
  const filters = within(summary.closest('details')!);
  function choose(name: string, value: string) {
    fireEvent.change(filters.getByRole('combobox', { name }), { target: { value } });
  }
  for (const [name, value] of [
    ['Раздел', 'lesson'],
    ['Папка', 'Spring'],
    ['Метка', 'City'],
    ['Уровень', 'B1'],
    ['Тип блока', 'open'],
  ] as const) {
    choose(name, value);
    expect(other.hidden).toBe(true);
    choose(name, '');
    expect(other.hidden).toBe(false);
  }
  choose('Папка', 'Spring');
  choose('Метка', 'City 2');
  expect(screen.getByText(/Шаблоны не найдены/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Сбросить фильтры' }));
  expect(screen.getByText('Найдено шаблонов · 2 из 2')).toBeTruthy();
  expect(first.closest('details')!.open).toBe(true);
  expect(selected.checked).toBe(true);
});

it('replays the original copy after a lost response and room refresh, then clears all checkboxes', async () => {
  const { post, update } = show([item], room);
  post.mockRejectedValueOnce(new RequestError(0, 'offline', 'Нет ответа'));
  fireEvent.click(await screen.findByText('Travel'));
  expect(screen.getByText(/«The museum».*13:00/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Выбрать всё'));
  expect(screen.getByText('Всего · 5 мин')).toBeTruthy();
  expect(hasUnsavedChanges()).toBe(true);
  fireEvent.click(screen.getByLabelText('Снять выбор'));
  expect(hasUnsavedChanges()).toBe(false);
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Добавить скрытые копии' });
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('Выбрать всё'));
  fireEvent.click(submit);
  await screen.findByText('Повторить отправку');
  update({ material_version: 10 });
  expect(screen.queryByText('Данные изменились')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Повторить отправку' }));
  await screen.findByText('Сохранено');
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    headers: { 'Idempotency-Key': expect.any(String) },
    body: { item_id: 10, indices: [0, 1], expected_version: 9 },
  });
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
  expect(hasUnsavedChanges()).toBe(false);
  expect(screen.queryByRole('checkbox', { checked: true })).toBeNull();
  expect(screen.getByText('Выбрано блоков · 0 из 2')).toBeTruthy();
});

it('blocks a fresh copy if the lesson changed and never offers to copy an empty template', async () => {
  const { post, update } = show([item, { ...item, id: 12, title: 'Empty', blocks: [] }], room);
  fireEvent.click(await screen.findByText('Empty'));
  expect(screen.getByText('В шаблоне нет блоков.')).toBeTruthy();
  fireEvent.click(screen.getByText('Travel'));
  fireEvent.click(screen.getByLabelText('Выбрать всё'));
  update({ version: 9 });
  expect(screen.getByText('Данные изменились')).toBeTruthy();
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Добавить скрытые копии' });
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByText('Загрузить с сервера'));
  expect(screen.queryByRole('checkbox', { checked: true })).toBeNull();
  expect(post).not.toHaveBeenCalled();
});
