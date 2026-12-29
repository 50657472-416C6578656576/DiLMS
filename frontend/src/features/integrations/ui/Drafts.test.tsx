import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { Account, type Profile } from '../../../shared/api/queries';
import { api, RequestError, type Read } from '../../../shared/api/client';
import { hasUnsavedChanges } from '../../../shared/lib/navigation';
import { Drafts } from './Drafts';

type Draft = Read<'/api/v2/drafts'>['items'][number];
type Teacher = Extract<Read<'/api/v2/lessons/{lesson_id}/room'>, { role: 'teacher' }>;
const draft: Draft = {
  id: 8,
  version: 3,
  title: 'Coffee shop',
  due: null,
  mode: 'lesson',
  state: 'pending',
  lesson_id: null,
  material_id: null,
  created_at: '2037-01-21T22:15:00Z',
  author_role: 'support',
  blocks: [
    { kind: 'text', prompt: 'Read the example.', hint: '' },
    {
      kind: 'choice',
      prompt: 'Choose the verb.',
      choices: ['go', 'went'],
      accepted: ['went'],
      hint: 'Past tense',
    },
  ],
};
const room: Teacher = {
  role: 'teacher',
  lesson: {
    id: 9,
    student_id: 3,
    material_id: 6,
    material_version: 7,
    title: 'Friday',
    start: '2038-04-04T22:00:00Z',
    duration: 60,
    status: 'planned',
    published: true,
    version: 1,
    call_url: '',
  },
  classroom: { open: false, epoch: 1, relay: false, until: null },
  profile_progress: {
    continuation: { value: '', version: null },
    revision: { value: '', version: null },
  },
  summary: '',
  outline: [],
  blocks: [],
  private_note: '',
  revision: '',
  continuation: '',
};
function mount(
  role: 'support' | 'teacher' | 'student',
  items: Draft[] | null = [],
  classroom?: Teacher,
  draftId = 0,
) {
  const user: Profile = {
    id: 3,
    role,
    name: 'Пример',
    timezone: 'Asia/Shanghai',
    student_id: null,
    version: 1,
  };
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  if (items) client.setQueryData([1, 3, role, 'drafts'], items);
  const view = (id: number) => (
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        {classroom ? <Drafts room={classroom} draftId={id} /> : <Drafts draftId={id} />}
      </Account.Provider>
    </QueryClientProvider>
  );
  const { rerender } = render(view(draftId));
  return (id: number) => rerender(view(id));
}
const page = (items: Draft[]) => ({ data: { items, next_cursor: null }, response: new Response() });
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const json = () => screen.getByLabelText<HTMLTextAreaElement>('Предложение в формате JSON');
const fill = (value: string) => fireEvent.change(json(), { target: { value } });
const saved = { data: { id: draft.id, version: 0 }, response: new Response(null, { status: 201 }) };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(['teacher', 'support'] as const)(
  'opens only the linked queue row for %s and follows new links without extra reads',
  async (role) => {
    const linked = { ...draft, id: 12, title: 'Linked draft' };
    const get = vi.spyOn(api, 'GET').mockResolvedValueOnce(page([draft, linked]));
    const navigate = mount(role, null, undefined, linked.id);
    expect(screen.queryByText(/Черновик недоступен/)).toBeNull();
    const summary = await screen.findByText(linked.title);
    expect(document.activeElement).toBe(summary);
    expect(summary.closest('details')?.open).toBe(true);
    expect(screen.getByText(draft.title).closest('details')?.open).toBe(false);
    fireEvent.click(summary);
    navigate(linked.id);
    expect(summary.closest('details')?.open).toBe(false);
    navigate(draft.id);
    expect(document.activeElement).toBe(screen.getByText(draft.title));
    expect(screen.getByText(draft.title).closest('details')?.open).toBe(true);
    navigate(0);
    expect(document.querySelector('.draft-queue details[open]')).toBeNull();
    expect(screen.queryByText(/Черновик недоступен/)).toBeNull();
    expect(get).toHaveBeenCalledExactlyOnceWith('/api/v2/drafts', expect.anything());
  },
);

const applied = { ...draft, id: 12, state: 'applied' };
const detail = (item: Draft) => ({ data: item, response: new Response() });

it.each(['teacher', 'support'] as const)(
  'shows a linked applied draft read-only to %s, then hides it on loss of access',
  async (role) => {
    const get = vi
      .spyOn(api, 'GET')
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(detail(applied))
      .mockResolvedValueOnce(page([]))
      .mockRejectedValueOnce(new RequestError(404, 'missing', 'Запись недоступна.'));
    mount(role, null, undefined, applied.id);
    const summary = await screen.findByText(applied.title);
    expect(get).toHaveBeenNthCalledWith(1, '/api/v2/drafts', expect.anything());
    expect(get).toHaveBeenNthCalledWith(2, '/api/v2/drafts/{draft_id}', {
      params: { path: { draft_id: 12 } },
      signal: expect.any(AbortSignal),
    });
    expect(document.activeElement).toBe(summary);
    expect(summary.closest('details')?.open).toBe(true);
    expect(summary.textContent).toContain('Черновик применён');
    expect(screen.getByRole('link', { name: 'Ссылка на черновик' }).getAttribute('href')).toBe(
      '#drafts/12',
    );
    expect(screen.getByText('Choose the verb.')).toBeTruthy();
    expect(button('Скопировать JSON')).toBeTruthy();
    expect(screen.queryByText('Отклонить')).toBeNull();
    expect(screen.queryByText('Применить выбранное')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('link', { name: /урок/ })).toBeNull();
    fireEvent.click(button('Обновить список'));
    await screen.findByText(/Черновик недоступен/);
    expect(screen.queryByText(applied.title)).toBeNull();
    expect(screen.queryByText('Choose the verb.')).toBeNull();
    expect(screen.getByRole('link', { name: 'К списку' }).getAttribute('href')).toBe('#drafts');
    expect(get).toHaveBeenCalledTimes(4);
  },
);

it('waits for the queue when the linked draft is pending but absent from the last list', async () => {
  const get = vi
    .spyOn(api, 'GET')
    .mockResolvedValueOnce(detail(draft))
    .mockResolvedValueOnce(page([draft]));
  mount('teacher', [], undefined, draft.id);
  await screen.findByText(/Очередь изменилась/);
  expect(screen.queryByText(draft.title)).toBeNull();
  expect(screen.queryByText('Отклонить')).toBeNull();
  fireEvent.click(button('Обновить список'));
  const summary = await screen.findByText(draft.title);
  expect(document.activeElement).toBe(summary);
  expect(button('Отклонить')).toBeTruthy();
  expect(get).toHaveBeenCalledTimes(2);
});

it('never loads draft history after the queue request fails', async () => {
  const get = vi.spyOn(api, 'GET').mockRejectedValueOnce(new RequestError(403, 'denied', 'Нет доступа'));
  mount('teacher', null, undefined, applied.id);
  await screen.findByText('Нет доступа');
  expect(get).toHaveBeenCalledExactlyOnceWith('/api/v2/drafts', expect.anything());
});

it.each([
  { ...applied, author_role: 'teacher' },
  { ...applied, lesson_id: 3 },
  { ...applied, id: 44 },
  { ...applied, state: 'discarded' },
])('does not expose an ineligible draft to support', async (item) => {
  vi.spyOn(api, 'GET').mockResolvedValueOnce(detail(item));
  mount('support', [], undefined, applied.id);
  await screen.findByText(/Черновик недоступен/);
  expect(screen.queryByText(applied.title)).toBeNull();
  expect(screen.queryByText('Choose the verb.')).toBeNull();
});

it('does not open a linked draft outside the current lesson', () => {
  const get = vi.spyOn(api, 'GET');
  const elsewhere = { ...draft, id: 12, title: 'Elsewhere', lesson_id: 4 };
  mount('teacher', [draft, elsewhere], room, elsewhere.id);
  expect(screen.queryByText(elsewhere.title)).toBeNull();
  expect(screen.getByText(/Черновик недоступен/)).toBeTruthy();
  expect(screen.getByText(draft.title).closest('details')?.open).toBe(false);
  expect(get).not.toHaveBeenCalled();
});

it('prepares a bounded teaching-only prompt locally and selects it when copying is denied', async () => {
  const post = vi.spyOn(api, 'POST');
  const writeText = vi.fn().mockRejectedValue(new Error('denied'));
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  mount('support');
  expect(button('Скопировать запрос').disabled).toBe(true);
  expect(screen.getByLabelText<HTMLInputElement>('Количество блоков').value).toBe('5');
  expect(screen.getByLabelText<HTMLSelectElement>('Уровень английского').value).toBe('A2');
  fireEvent.change(screen.getByLabelText('Тема подборки'), { target: { value: 'At a café' } });
  fireEvent.change(screen.getByLabelText('Уровень английского'), { target: { value: 'C1' } });
  const count = screen.getByLabelText('Количество блоков');
  for (const value of ['0', '31', '1.2']) {
    fireEvent.change(count, { target: { value } });
    expect(button('Скопировать запрос').disabled).toBe(true);
  }
  fireEvent.change(count, { target: { value: '3' } });
  fireEvent.click(button('Скопировать запрос'));
  await screen.findByText(/Скопируйте текст вручную/);
  const prompt = window.getSelection()?.toString();
  expect(prompt).toMatch(/C1.*At a café.*\nКоличество блоков — 3/);
  expect(prompt).toContain('"accepted":["went"]');
  expect(prompt).not.toMatch(/lesson_id|publish|read_notes|token/);
  expect(post).not.toHaveBeenCalled();
});

it('filters commands, retries with the original key, opens the new draft and lets support return to its row', async () => {
  vi.spyOn(api, 'GET')
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce(page([draft]));
  const post = vi
    .spyOn(api, 'POST')
    .mockRejectedValueOnce(new RequestError(503, 'unavailable', 'Повторите позже'))
    .mockResolvedValueOnce(saved);
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  mount('support');
  const raw = JSON.stringify({ ...draft, lesson_id: 29, publish: true });
  fill(raw);
  fireEvent.click(button('Добавить черновик'));
  await screen.findByText('Повторить отправку');
  expect(json().value).toBe(raw);
  fireEvent.click(button('Повторить отправку'));
  const summary = await screen.findByText(draft.title);
  await waitFor(() => expect(document.activeElement).toBe(summary));
  expect(summary.closest('details')?.open).toBe(true);
  expect(summary.textContent).toMatch(/Администратор.*22 января.*06:15.*Блоков 2/);
  expect(json().value).toBe('');
  expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
  expect(post).toHaveBeenLastCalledWith('/api/v2/drafts', {
    headers: { 'Idempotency-Key': expect.any(String) },
    body: {
      lesson_id: null,
      title: draft.title,
      blocks: [{ ...draft.blocks[0], choices: [], accepted: [] }, draft.blocks[1]],
      mode: 'lesson',
      due: null,
    },
  });
  expect(screen.getByRole('link', { name: 'Ссылка на черновик' }).getAttribute('href')).toBe(
    '#drafts/8',
  );
  expect(screen.queryByRole('link', { name: /урок|календар/ })).toBeNull();
  expect(screen.queryByLabelText('Назначение')).toBeNull();
  expect(screen.queryByText('Применить выбранное')).toBeNull();
  fireEvent.click(button('Скопировать JSON'));
  expect(JSON.parse(writeText.mock.calls[0]![0])).toEqual({
    title: draft.title,
    blocks: draft.blocks,
    mode: 'lesson',
    due: null,
  });
  fireEvent.click(button('К списку'));
  expect(summary.closest('details')?.open).toBe(false);
  expect(document.activeElement).toBe(summary);
});

it('recovers from denied clipboard, broken JSON and oversized files without sending or losing text', async () => {
  const post = vi.spyOn(api, 'POST');
  vi.stubGlobal('navigator', { clipboard: undefined });
  mount('teacher');
  fireEvent.click(button('Вставить из буфера'));
  await screen.findByText(/Вставьте JSON вручную/);
  for (const [raw, error] of [
    ['{', 'кавычки'],
    ['[]', 'до 30 блоков'],
    [JSON.stringify(Array(31).fill(draft.blocks[0])), 'до 30 блоков'],
  ] as const) {
    fill(raw);
    fireEvent.click(button('Добавить черновик'));
    expect((await screen.findByRole('alert')).textContent).toContain(error);
    expect(json().value).toBe(raw);
  }
  fill('unfinished');
  fireEvent.change(screen.getByLabelText('Файл JSON'), {
    target: { files: [new File(['x'.repeat(262145)], 'big.json')] },
  });
  await screen.findByText(/превышает 256 КБ/);
  expect(json().value).toBe('unfinished');
  expect(post).not.toHaveBeenCalled();
});

it('replaces an uncertain file import with a new clipboard block and keeps only the open lesson target', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(saved);
  vi.spyOn(api, 'GET').mockResolvedValue(page([]));
  vi.stubGlobal('navigator', {
    clipboard: {
      readText: async () => JSON.stringify({ kind: 'open', prompt: 'New question', lesson_id: 100 }),
    },
  });
  mount('teacher', [], room);
  fireEvent.click(screen.getByText('Импортировать из чата'));
  const raw = JSON.stringify([draft.blocks[0]]);
  const file = Object.assign(new File([raw], 'test.json'), { text: async () => raw });
  fireEvent.change(screen.getByLabelText('Файл JSON'), { target: { files: [file] } });
  await waitFor(() => expect(json().value).toBe(raw));
  expect(hasUnsavedChanges()).toBe(true);
  fireEvent.click(button('Добавить черновик'));
  await screen.findByText('Повторить отправку');
  expect(post.mock.calls[0]?.[1]).toMatchObject({ body: { title: 'Read the example.', lesson_id: 9 } });
  fireEvent.click(button('Вставить из буфера'));
  await screen.findByText('Добавить черновик');
  fireEvent.click(button('Добавить черновик'));
  await screen.findByText(/Черновик добавлен в список/);
  expect(post.mock.calls[1]?.[1]).toMatchObject({ body: { title: 'New question', lesson_id: 9 } });
  const keys = post.mock.calls.map(([, options]: [unknown, { headers: HeadersInit }]) =>
    new Headers(options.headers).get('Idempotency-Key'),
  );
  expect(keys).toEqual([expect.any(String), expect.any(String)]);
  expect(keys[0]).not.toBe(keys[1]);
  expect(hasUnsavedChanges()).toBe(false);
});

it('refreshes only the queue, links unassigned and linked drafts, and clears cached details on denial', async () => {
  const get = vi
    .spyOn(api, 'GET')
    .mockResolvedValueOnce(page([draft, { ...draft, id: 11, lesson_id: 12, title: 'Friday' }]))
    .mockRejectedValueOnce(new RequestError(403, 'denied', 'Нет доступа'));
  mount('teacher');
  fill('unfinished');
  fireEvent.click(button('Обновить список'));
  fireEvent.click(await screen.findByText(draft.title));
  fireEvent.click(screen.getByText('Friday'));
  expect(screen.getByRole('link', { name: /Выбрать урок/ }).getAttribute('href')).toBe('#calendar');
  expect(screen.getByRole('link', { name: /Перейти к уроку/ }).getAttribute('href')).toBe('#lesson/12');
  expect(screen.queryByText('Применить выбранное')).toBeNull();
  expect(get).toHaveBeenCalledExactlyOnceWith('/api/v2/drafts', expect.anything());
  fireEvent.click(button('Обновить список'));
  await screen.findByText('Нет доступа');
  expect(screen.queryByText(draft.title)).toBeNull();
  expect(json().value).toBe('unfinished');
});

it('selects only eligible blocks, cancels and then explicitly confirms homework in the current lesson', async () => {
  const user = userEvent.setup();
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValueOnce({ ...saved, data: { ...saved.data, created: 1 } });
  vi.spyOn(api, 'GET').mockResolvedValue(page([]));
  mount('teacher', [draft, { ...draft, id: 2, title: 'Elsewhere', lesson_id: 4 }], room);
  expect(screen.queryByText('Elsewhere')).toBeNull();
  await user.click(screen.getByText(draft.title));
  expect(screen.getAllByText('Choose the verb.')).toHaveLength(1);
  await user.click(screen.getByLabelText('Выбрать всё'));
  await user.click(screen.getByLabelText('Снять выбор'));
  await user.click(button('Применить выбранное'));
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(screen.getByLabelText('Выбрать всё'));
  await user.selectOptions(screen.getByLabelText('Назначение'), 'homework');
  expect(screen.getByLabelText<HTMLInputElement>(/Read the example/).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Срок домашней работы'), { target: { value: '2038-04-20' } });
  await user.selectOptions(screen.getByLabelText('Назначение'), 'lesson');
  await user.selectOptions(screen.getByLabelText('Назначение'), 'homework');
  expect(screen.getByLabelText<HTMLInputElement>('Срок домашней работы').value).toBe('2038-04-20');
  await user.click(button('Применить выбранное'));
  expect(screen.getByRole('dialog').textContent).toMatch(
    /сразу увидит.*\n.*Friday.*Ученик №3.*05\.04\.2038, 06:00.*1 из 2/,
  );
  await user.click(button('Отмена'));
  expect(post).not.toHaveBeenCalled();
  await user.click(button('Применить выбранное'));
  await user.click(button('Подтвердить'));
  await screen.findByText(/Заданий выдано на дом/);
  expect(screen.getByRole('link', { name: 'Открыть применённый черновик' }).getAttribute('href')).toBe(
    '#drafts/8',
  );
  expect(post).toHaveBeenCalledExactlyOnceWith('/api/v2/drafts/{draft_id}/applications', {
    headers: { 'Idempotency-Key': expect.any(String) },
    params: { path: { draft_id: 8 } },
    body: {
      mode: 'homework',
      indices: [1],
      due: '2038-04-20',
      expected_version: 3,
      lesson_id: 9,
      lesson_version: 1,
      material_id: 6,
      material_version: 7,
    },
  });
});

it('does not expose the queue or request proposals for pupils', () => {
  const get = vi.spyOn(api, 'GET');
  mount('student', [draft], undefined, draft.id);
  expect(screen.queryByText(draft.title)).toBeNull();
  expect(screen.queryByText('Импортировать из чата')).toBeNull();
  expect(get).not.toHaveBeenCalled();
});

it.each([true, false])(
  'blocks homework for a text-only proposal or an unpublished lesson (published %s)',
  async (published) => {
    const post = vi.spyOn(api, 'POST');
    mount('teacher', [published ? { ...draft, blocks: draft.blocks.slice(0, 1) } : draft], {
      ...room,
      lesson: { ...room.lesson, published },
    });
    fireEvent.click(screen.getByText(draft.title));
    fireEvent.click(screen.getByLabelText(published ? /Read the example/ : /Choose the verb/));
    fireEvent.change(screen.getByLabelText('Назначение'), { target: { value: 'homework' } });
    expect(screen.getByRole('status').textContent).toContain(
      published ? 'Текст можно добавить только в урок' : 'сначала опубликуйте урок',
    );
    fireEvent.click(button('Применить выбранное'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(post).not.toHaveBeenCalled();
  },
);

it('confirms discarding the named draft and returns focus to the list', async () => {
  const erase = vi
    .spyOn(api, 'DELETE')
    .mockResolvedValue({ response: new Response(null, { status: 204 }) });
  vi.spyOn(api, 'GET').mockResolvedValue(page([]));
  mount('support', [draft]);
  fireEvent.click(screen.getByText(draft.title));
  fireEvent.click(button('Отклонить'));
  expect(screen.getByRole('dialog').textContent).toMatch(/Coffee shop.*Восстановить/);
  fireEvent.click(button('Отмена'));
  expect(erase).not.toHaveBeenCalled();
  fireEvent.click(button('Отклонить'));
  fireEvent.click(button('Подтвердить'));
  await screen.findByText('Черновик удалён.');
  await waitFor(() => expect(screen.queryByText(draft.title)).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Мои черновики' }));
  expect(erase).toHaveBeenCalledExactlyOnceWith('/api/v2/drafts/{draft_id}', {
    params: { path: { draft_id: draft.id }, query: { expected_version: draft.version } },
  });
});

it.each(['file', 'clipboard', 'reformatted clipboard'])(
  'reuses the command key after a lost 201 and a repeated import from %s',
  async (source) => {
    const raw = JSON.stringify({ title: draft.title, blocks: draft.blocks });
    const file = Object.assign(new File([raw], 'test.json'), { text: async () => raw });
    const readText = vi
      .fn()
      .mockResolvedValueOnce(raw)
      .mockResolvedValueOnce(
        source === 'reformatted clipboard'
          ? JSON.stringify({ blocks: draft.blocks, title: draft.title }, null, 2)
          : raw,
      );
    vi.stubGlobal('navigator', { clipboard: { readText } });
    const post = vi
      .spyOn(api, 'POST')
      .mockRejectedValueOnce(new Error('Lost 201'))
      .mockResolvedValue(saved);
    vi.spyOn(api, 'GET').mockResolvedValue(page([draft]));
    mount('teacher');
    async function load() {
      if (source === 'file')
        fireEvent.change(screen.getByLabelText('Файл JSON'), { target: { files: [file] } });
      else fireEvent.click(button('Вставить из буфера'));
      await waitFor(() => expect(json().disabled).toBe(false));
    }
    await load();
    fireEvent.click(button('Добавить черновик'));
    await screen.findByText('Повторить отправку');
    await load();
    fireEvent.click(
      button(source === 'reformatted clipboard' ? 'Добавить черновик' : 'Повторить отправку'),
    );
    await screen.findByText(/Черновик добавлен в список/);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
    // Once acknowledged, an intentional new import of the same lesson is a separate command.
    fill(raw);
    fireEvent.click(button('Добавить черновик'));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
    expect(post.mock.calls[2]).not.toEqual(post.mock.calls[1]);
  },
);

it.each([
  { name: 'Лена', id: 8, other: 'Кира', start: '2038-04-04T22:00:00Z', local: '05.04.2038, 06:00' },
  { name: 'Кира', id: 9, other: 'Лена', start: '2038-04-05T23:15:00Z', local: '06.04.2038, 07:15' },
])(
  'distinguishes the Friday lesson for $name by pupil and the teacher’s local time',
  ({ name, id, other, start, local }) => {
    const post = vi.spyOn(api, 'POST');
    mount('teacher', [draft], {
      ...room,
      student_name: name,
      lesson: { ...room.lesson, id, student_id: id, start },
    });
    fireEvent.click(screen.getByText(draft.title));
    fireEvent.change(screen.getByLabelText('Назначение'), { target: { value: 'homework' } });
    fireEvent.click(screen.getByLabelText(/Choose the verb/));
    fireEvent.click(button('Применить выбранное'));
    const question = screen.getByRole('dialog').textContent;
    expect(question).toContain(`Урок «Friday» · ${name} · ${local}`);
    expect(question).not.toContain(other);
    expect(post).not.toHaveBeenCalled();
  },
);
