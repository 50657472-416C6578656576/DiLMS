import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError, type Read } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { clearTimers } from '../../../shared/lib/timers';
import { hasUnsavedChanges } from '../../../shared/lib/navigation';
import type { Teacher } from '../api';
import { Library } from './Library';
import { Publish, Tools } from './Tools';

const user: Profile = {
  id: 1,
  student_id: null,
  role: 'teacher',
  name: 'Teacher',
  version: 1,
  timezone: 'UTC',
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
    title: 'First',
    material_id: 7,
    version: 8,
    material_version: 9,
    call_url: '',
    start: '2027-01-01T10:00:00Z',
    duration: 60,
    status: 'planned',
    published: false,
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

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  clearTimers();
});

function openTools(initial = room) {
  const media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('matchMedia', () => media);
  const client = new QueryClient();
  const refresh = vi.spyOn(client, 'invalidateQueries');
  const view = (current: Teacher) => (
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Tools room={current} />
      </Account.Provider>
    </QueryClientProvider>
  );
  const { rerender } = render(view(initial));
  return { refresh, update: (next: Teacher) => rerender(view(next)) };
}

it('debounces edits, keeps focus and follows the acknowledged historical profile version during typing', async () => {
  vi.useFakeTimers();
  openTools();
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const patch = vi
    .spyOn(api, 'PATCH')
    .mockImplementationOnce(async () => {
      await waiting;
      return {
        data: { value: 'Станция', version: 3, profile_value: 'Музей', profile_version: 0 },
        response: new Response(),
      };
    })
    .mockResolvedValueOnce({
      data: { value: 'Станция метро', version: 4, profile_value: 'Музей', profile_version: 0 },
      response: new Response(),
    });
  const note = screen.getByLabelText<HTMLTextAreaElement>('Остановились на');
  note.focus();
  fireEvent.change(note, { target: { value: 'Ста' } });
  await act(() => vi.advanceTimersByTimeAsync(500));
  fireEvent.change(note, { target: { value: 'Станция' } });
  await act(() => vi.advanceTimersByTimeAsync(700));
  expect(patch).not.toHaveBeenCalled();
  expect(hasUnsavedChanges()).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(50));
  expect(patch.mock.calls[0]?.[1]).toMatchObject({
    params: { path: { lesson_id: 5 } },
    body: {
      field: 'continuation',
      material_id: 7,
      previous: '',
      value: 'Станция',
      expected_profile_version: null,
    },
  });
  expect(screen.getByText('Сохраняем…')).toBeTruthy();
  expect(note.disabled).toBe(false);
  fireEvent.change(note, { target: { value: 'Станция метро' } });
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(patch).toHaveBeenCalledOnce();
  await act(async () => release());
  expect(patch).toHaveBeenCalledTimes(2);
  expect(patch.mock.calls[1]?.[1]).toMatchObject({
    body: {
      field: 'continuation',
      previous: 'Станция',
      value: 'Станция метро',
      expected_profile_version: 0,
    },
  });
  expect(screen.getByText('В карточке · Музей')).toBeTruthy();
  expect(document.activeElement).toBe(note);
  expect(screen.getByDisplayValue('Станция метро')).toBe(note);
  expect(screen.getByText('Сохранено')).toBeTruthy();
  expect(hasUnsavedChanges()).toBe(false);
});

it('sends private text on blur, retries safely, and leaves the shared summary on explicit save', async () => {
  const { refresh } = openTools({ ...room, private_note: 'Вчера' });
  const patch = vi
    .spyOn(api, 'PATCH')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ data: { value: 'Сегодня', version: 4 }, response: new Response() })
    .mockResolvedValueOnce({ data: { value: 'Список', version: 5 }, response: new Response() });
  const note = screen.getByLabelText('Личные заметки');
  fireEvent.change(note, { target: { value: 'Сегодня' } });
  fireEvent.blur(note);
  const retry = await screen.findByText('Повторить отправку');
  expect(refresh).toHaveBeenCalledWith({ queryKey: [1, user.id, user.role, 'lesson', 5, 'room'] });
  expect(screen.getByDisplayValue('Сегодня')).toBe(note);
  expect(hasUnsavedChanges()).toBe(true);
  fireEvent.click(retry);
  await screen.findByText('Сохранено');
  expect(patch).toHaveBeenCalledTimes(2);
  for (const call of patch.mock.calls) {
    expect(call[1]).toEqual(
      expect.objectContaining({
        body: { material_id: 7, field: 'private_note', previous: 'Вчера', value: 'Сегодня' },
      }),
    );
  }
  const summary = screen.getByLabelText('Общий конспект');
  expect(screen.queryByRole('button', { name: 'Сохранить конспект' })).toBeNull();
  fireEvent.change(summary, { target: { value: 'Список' } });
  fireEvent.blur(summary);
  expect(patch).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText('Сохранить конспект'));
  await waitFor(() => expect(patch).toHaveBeenCalledTimes(3));
  expect(patch.mock.calls[2]?.[1]).toMatchObject({
    body: { material_id: 7, field: 'summary', value: 'Список' },
  });
});

it('compares both lesson and profile after conflict and only retries against the versions on screen', async () => {
  const { update } = openTools();
  const patch = vi
    .spyOn(api, 'PATCH')
    .mockRejectedValueOnce(new RequestError(409, 'note.changed', 'Заметка изменилась'))
    .mockResolvedValueOnce({
      data: { value: 'Мой текст', version: 5, profile_value: 'Мой текст', profile_version: 3 },
      response: new Response(),
    });
  const note = screen.getByLabelText('Повторить');
  fireEvent.change(note, { target: { value: 'Мой текст' } });
  fireEvent.blur(note);
  await screen.findByText('Заметка изменилась');
  update({
    ...room,
    revision: 'Рынок',
    profile_progress: { ...room.profile_progress, revision: { value: 'Цвета', version: 2 } },
  });
  expect(screen.getByText('В уроке · Рынок')).toBeTruthy();
  expect(screen.getByText('В карточке · Цвета')).toBeTruthy();
  expect(screen.getByDisplayValue('Мой текст')).toBe(note);
  expect(patch).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('Оставить мой вариант'));
  await screen.findByText('Сохранено');
  expect(patch.mock.calls[1]?.[1]).toMatchObject({
    body: { field: 'revision', previous: 'Рынок', value: 'Мой текст', expected_profile_version: 2 },
  });
});

it('preserves drafts for copying when the meeting topic changes, including the open plan and summary', async () => {
  const { update } = openTools({ ...room, lesson: { ...room.lesson, published: true } });
  const patch = vi.spyOn(api, 'PATCH');
  const summary = screen.getByLabelText('Общий конспект');
  const note = screen.getByLabelText('Личные заметки');
  fireEvent.change(summary, { target: { value: 'Общий текст' } });
  fireEvent.change(note, { target: { value: 'Приватный текст' } });
  fireEvent.click(screen.getByText(/План урока ·/));
  fireEvent.change(screen.getByLabelText('Цели урока'), { target: { value: 'Старый план' } });
  update({
    ...room,
    lesson: { ...room.lesson, material_id: 9, published: true },
    private_note: 'Новое',
  });
  expect(screen.getByDisplayValue('Старый план')).toBeTruthy();
  expect(screen.getByDisplayValue('Общий текст')).toBe(summary);
  expect(screen.getByDisplayValue('Приватный текст')).toBe(note);
  expect(screen.queryByText('Оставить мой вариант')).toBeNull();
  expect(screen.getByText<HTMLButtonElement>('Сохранить конспект').disabled).toBe(true);
  fireEvent.submit(summary.closest('form')!);
  fireEvent.blur(note);
  expect(patch).not.toHaveBeenCalled();
  expect(screen.getAllByText('Загрузить с сервера')).toHaveLength(3);
  fireEvent.click(within(note.closest('section')!).getByText('Загрузить с сервера'));
  expect(screen.getByDisplayValue('Новое')).toBe(note);
});

it('ignores a late reply for the replaced material even after loading the new note', async () => {
  const { update } = openTools();
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const patch = vi.spyOn(api, 'PATCH').mockImplementationOnce(async () => {
    await waiting;
    return { data: { value: 'Старый текст', version: 1 }, response: new Response() };
  });
  const note = screen.getByLabelText('Личные заметки');
  fireEvent.change(note, { target: { value: 'Старый текст' } });
  fireEvent.blur(note);
  fireEvent.change(note, { target: { value: 'Дополнение' } });
  update({ ...room, lesson: { ...room.lesson, material_id: 9 }, private_note: 'Новое' });
  expect(screen.getByDisplayValue('Дополнение')).toBe(note);
  expect(screen.queryByText('Оставить мой вариант')).toBeNull();
  fireEvent.click(screen.getByText('Загрузить с сервера'));
  await act(async () => release());
  expect(screen.getByDisplayValue('Новое')).toBe(note);
  expect(patch).toHaveBeenCalledOnce();
  expect(hasUnsavedChanges()).toBe(false);
});

function mount(narrow: boolean) {
  const media = Object.assign(new EventTarget(), { matches: narrow });
  vi.stubGlobal('matchMedia', () => media);
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Tools room={room} />
      </Account.Provider>
    </QueryClientProvider>,
  );
  // jsdom has no dialog methods. Simulate the native focus target and close event.
  const dialog = container.querySelector('dialog')!;
  dialog.showModal = () => {
    dialog.open = true;
    dialog.querySelector('button')!.focus();
  };
  dialog.close = () => {
    dialog.open = false;
    fireEvent(dialog, new Event('close'));
  };
  return (matches: boolean) => {
    media.matches = matches;
    media.dispatchEvent(new Event('change'));
  };
}

it('keeps unsaved notes and the running clock when the teacher closes the panel', async () => {
  mount(true);
  const patch = vi.spyOn(api, 'PATCH').mockRejectedValueOnce(new Error('offline'));
  const trigger = screen.getByRole('button', { name: 'Инструменты' });
  expect(screen.queryByRole('timer')).toBeNull();
  expect(screen.queryByRole('textbox', { name: 'Личные заметки' })).toBeNull();
  fireEvent.click(trigger);
  const panel = screen.getByRole('dialog', { name: 'Инструменты' });
  expect(trigger.getAttribute('aria-controls')).toBe(panel.id);
  const close = within(panel).getByRole('button', { name: 'Закрыть инструменты' });
  expect(document.activeElement).toBe(close);
  fireEvent.click(within(panel).getByRole('button', { name: 'Запустить таймер' }));
  const privateSection = within(panel).getByText('Только мне').closest('section')!;
  expect(within(privateSection).queryByLabelText('Общий конспект')).toBeNull();
  const note = within(privateSection).getByLabelText('Личные заметки');
  fireEvent.click(within(panel).getByRole('button', { name: 'К конспекту' }));
  const summary = within(panel).getByLabelText('Общий конспект');
  expect(document.activeElement).toBe(summary);
  fireEvent.change(summary, { target: { value: 'Shared draft' } });
  fireEvent.click(within(panel).getByRole('button', { name: 'К личным заметкам' }));
  expect(document.activeElement).toBe(note);
  fireEvent.change(note, { target: { value: 'Draft' } });
  fireEvent.click(close);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);
  expect(screen.getByDisplayValue('Draft')).toBe(note);
  expect(screen.getByDisplayValue('Shared draft')).toBe(summary);
  expect(screen.getByRole('button', { name: 'Приостановить таймер' })).toBeTruthy();
  await screen.findByRole('button', { name: 'Повторить отправку' });
  expect(patch).toHaveBeenCalledOnce();
  expect(patch.mock.calls[0]?.[1]).toMatchObject({ body: { field: 'private_note', value: 'Draft' } });
});

it('keeps a single focused block editor across sidebar and dialog layouts', () => {
  const resize = mount(false);
  const sidebar = screen.getByRole('complementary', { name: 'Инструменты' });
  expect(screen.queryByRole('button', { name: 'Инструменты' })).toBeNull();
  expect(within(sidebar).getByRole('timer')).toBeTruthy();
  const editor = within(sidebar).getByRole('textbox', { name: 'Текст блока' });
  editor.focus();
  fireEvent.change(editor, { target: { value: 'New block' } });
  resize(true);
  const panel = screen.getByRole('dialog', { name: 'Инструменты' });
  expect(within(panel).getByDisplayValue('New block')).toBe(editor);
  expect(document.activeElement).toBe(editor);
  resize(false);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(within(sidebar).getByDisplayValue('New block')).toBe(editor);
  expect(document.activeElement).toBe(editor);
  expect(screen.getAllByLabelText('Текст блока')).toHaveLength(1);
});

const sample: Teacher['blocks'][number] = {
  id: 21,
  revision_id: 22,
  version: 23,
  kind: 'text',
  prompt: 'Warm up',
  url: '',
  visible: false,
  minutes: 1,
  options: [],
  assets: [],
  warmup: false,
  skill: '',
  hint: '',
  answer_key: [],
  assignment: null,
};

it('budgets class time without homework and shows unestimated blocks, spare time and overruns', () => {
  const homework: Teacher['blocks'][number] = {
    ...sample,
    id: 33,
    minutes: 25,
    assignment: {
      ...sample,
      id: 34,
      lesson_id: 5,
      material_id: 7,
      block_id: 33,
      block_revision_id: 22,
      mode: 'homework',
      status: 'draft',
      due: null,
      priority: false,
      retired: false,
      draft: null,
      draft_cleared: false,
      attempts: [],
      adaptation: null,
    },
  };
  const { update } = openTools({
    ...room,
    blocks: [{ ...sample, minutes: 40 }, { ...sample, id: 32, minutes: 0 }, homework],
  });
  expect(screen.getByRole('button', { name: 'План урока · 40 из 60 мин' })).toBeTruthy();
  expect(screen.getByText('В запасе 20 мин · без оценки 1')).toBeTruthy();
  const progress = screen.getByRole<HTMLProgressElement>('progressbar', {
    name: 'Запланированное время',
  });
  expect([progress.value, progress.max]).toEqual([40, 60]);
  update({
    ...room,
    blocks: [
      { ...sample, minutes: 60 },
      { ...homework, minutes: 0 },
    ],
  });
  expect(screen.getByText('Ровно по плану')).toBeTruthy();
  update({ ...room, blocks: [{ ...sample, minutes: 75 }] });
  expect(screen.getByText('Превышение на 15 мин')).toBeTruthy();
  expect(progress.value).toBe(60);
});

const template: Read<'/api/v2/library/items'>['items'][number] = {
  id: 31,
  version: 32,
  category: 'lesson',
  title: 'Plans',
  folder: 'Grammar',
  level: 'A2',
  tags: ['Future', 'Время'],
  blocks: [sample, { ...sample, prompt: 'Next year' }],
};

function library(lesson?: Teacher) {
  vi.spyOn(api, 'GET').mockResolvedValue({
    data: { items: [template], next_cursor: null },
    response: new Response(),
  });
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Account.Provider value={{ user, generation: 1 }}>
        {lesson ? <Library room={lesson} /> : <Library />}
      </Account.Provider>
    </QueryClientProvider>,
  );
  return post;
}

it('searches title, folder, tags and level but does not offer copying outside a lesson', async () => {
  library();
  const search = await screen.findByRole('searchbox', { name: 'Поиск по библиотеке' });
  const summary = screen.getByText('Plans');
  expect(summary.textContent).toContain('Блоков · 2');
  const item = summary.closest('details')!;
  fireEvent.click(summary);
  const show = screen.getByRole('button', { name: 'Просмотреть материал' });
  show.focus();
  fireEvent.click(show);
  const preview = within(screen.getByRole('dialog', { name: 'Просмотр материала' }));
  expect(preview.getByText('Warm up')).toBeTruthy();
  expect(preview.getByText('Next year')).toBeTruthy();
  fireEvent.click(preview.getByRole('button', { name: 'Закрыть' }));
  expect(document.activeElement).toBe(show);
  expect(screen.queryByText('Добавить скрытые копии')).toBeNull();
  expect(screen.queryByText('Сохранить в библиотеку')).toBeNull();
  fireEvent.change(search, { target: { value: 'absent' } });
  expect(item.hidden).toBe(true);
  expect(screen.getByText(/Шаблоны не найдены/)).toBeTruthy();
  fireEvent.change(search, { target: { value: ' PLANS   grammar время A2 ' } });
  expect(item.hidden).toBe(false);
  expect(item.open).toBe(true);
});

it('requires a title and selected copyable lesson blocks, then clears the selection on save', async () => {
  const post = library({
    ...room,
    blocks: [{ ...sample, id: 12, kind: 'file', prompt: 'File' }, sample],
  });
  await screen.findByText('Plans');
  const summary = screen.getByText('Сохранить в библиотеку');
  fireEvent.click(summary);
  const form = within(summary.closest('details')!);
  expect(form.queryByLabelText(/File/)).toBeNull();
  const title = form.getByLabelText('Название шаблона');
  const submit = form.getByRole<HTMLButtonElement>('button', { name: 'Создать шаблон' });
  expect(submit.disabled).toBe(true);
  fireEvent.submit(submit.form!);
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(form.getByRole('checkbox', { name: /Warm up/ }));
  expect(form.getByText('Выбрано блоков · 1 из 1')).toBeTruthy();
  fireEvent.change(title, { target: { value: '   ' } });
  fireEvent.click(submit);
  expect(post).not.toHaveBeenCalled();
  fireEvent.change(title, { target: { value: 'First steps' } });
  fireEvent.click(submit);
  await form.findByText('Сохранено');
  expect(post).toHaveBeenCalledExactlyOnceWith(
    '/api/v2/library/items',
    expect.objectContaining({
      body: expect.objectContaining({
        material_id: 7,
        title: 'First steps',
        blocks: [{ id: 21, revision_id: 22, version: 23 }],
      }),
    }),
  );
  expect(form.getByText('Выбрано блоков · 0 из 1')).toBeTruthy();
  expect(form.getByRole<HTMLButtonElement>('button', { name: 'Создать шаблон' }).disabled).toBe(true);
});

it('adds only selected indices as hidden copies from an open lesson', async () => {
  const post = library(room);
  fireEvent.click(await screen.findByText('Plans'));
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Добавить скрытые копии' });
  expect(submit.disabled).toBe(true);
  fireEvent.submit(submit.form!);
  expect(post).not.toHaveBeenCalled();
  const checkbox = screen.getByRole('checkbox', { name: /Next year/ });
  fireEvent.click(checkbox);
  expect(screen.getByText('Выбрано блоков · 1 из 2')).toBeTruthy();
  fireEvent.click(checkbox);
  expect(submit.disabled).toBe(true);
  fireEvent.click(checkbox);
  fireEvent.click(submit);
  await screen.findByText('Сохранено');
  expect(post).toHaveBeenCalledExactlyOnceWith(
    '/api/v2/library/copies',
    expect.objectContaining({
      body: {
        lesson_id: 5,
        lesson_version: 8,
        expected_version: 9,
        material_id: 7,
        item_id: 31,
        item_version: 32,
        indices: [1],
      },
    }),
  );
  expect(screen.getByText('Выбрано блоков · 0 из 2')).toBeTruthy();
});

it('requires a new confirmation after a live block replacement with the same visible count', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  const client = new QueryClient();
  const view = (revision_id: number) => (
    <QueryClientProvider client={client}>
      <Publish room={{ ...room, blocks: [{ ...sample, visible: true, revision_id }] }} />
    </QueryClientProvider>
  );
  const { rerender } = render(view(21));
  fireEvent.click(screen.getByRole('button', { name: 'Опубликовать' }));
  expect(screen.getByRole('dialog')).toBeTruthy();
  rerender(view(22));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Опубликовать' }));
  fireEvent.click(screen.getByRole('button', { name: 'Подтвердить' }));
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  expect(post.mock.calls[0]?.[1]).toMatchObject({ body: { visible_blocks: [{ revision_id: 22 }] } });
});

it('confirms the saved summary and never replays a previous publication after a refresh', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ data: {}, response: new Response() });
  const client = new QueryClient();
  const view = (current: Teacher) => (
    <QueryClientProvider client={client}>
      <Publish room={current} />
    </QueryClientProvider>
  );
  const { rerender } = render(view(room));
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  expect(screen.getByText(/Черновик · материалы скрыты/)).toBeTruthy();
  click('Опубликовать');
  const updated = { ...room, summary: 'Сохранённые примеры' };
  rerender(view(updated));
  expect(screen.queryByRole('dialog')).toBeNull();
  click('Опубликовать');
  expect(screen.getByText(/Ученик увидит сохранённый общий конспект/)).toBeTruthy();
  expect(screen.getByRole('dialog').textContent).toContain(
    'Ученик увидит в календаре все занятия с этой темой',
  );
  expect(post).not.toHaveBeenCalled();
  click('Подтвердить');
  fireEvent.click(await screen.findByRole('button', { name: 'Повторить отправку' }));
  click('Подтвердить');
  await screen.findByRole('button', { name: 'Повторить отправку' });
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
  rerender(view({ ...updated, lesson: { ...room.lesson, published: true, material_version: 10 } }));
  expect(screen.queryByRole('button', { name: 'Повторить отправку' })).toBeNull();
  click('Снять с публикации');
  const warning = screen.getByRole('dialog').textContent;
  expect(warning).toContain('Ученик перестанет видеть в календаре все занятия с этой темой');
  expect(warning).toContain('Все открытые классы этих занятий закроются');
  expect(post).toHaveBeenCalledTimes(2);
  click('Подтвердить');
  await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
  expect(post.mock.calls[2]?.[1]).toMatchObject({ body: { published: false, expected_version: 10 } });
});

it('keeps a block draft readable after another tab swaps the lesson topic and blocks retargeting', () => {
  const { update } = openTools();
  const editor = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Текст блока' });
  fireEvent.change(editor, { target: { value: 'Original draft' } });
  update({ ...room, lesson: { ...room.lesson, material_id: 20, title: 'A new topic' } });
  expect(screen.getByText('Тема занятия изменилась')).toBeTruthy();
  expect(screen.getByDisplayValue('Original draft')).toBe(editor);
  expect(editor.closest('fieldset[disabled]')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Удалить черновик и открыть новую тему' }));
  expect(screen.queryByDisplayValue('Original draft')).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Текст блока' }).closest('fieldset[disabled]')).toBeNull();
});
