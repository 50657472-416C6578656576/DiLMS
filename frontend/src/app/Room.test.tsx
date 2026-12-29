import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Room as LessonRoom } from '../features/content';
import { Account, type Profile } from '../shared/api/queries';
import { api, RequestError } from '../shared/api/client';
import Room from './Room';

type StudentRoom = Extract<LessonRoom, { role: 'student' }>;
const user: Profile = {
  id: 2,
  role: 'student',
  student_id: 3,
  name: 'Student',
  timezone: 'Asia/Shanghai',
  version: 1,
  messenger_url: '',
};
const room: StudentRoom = {
  role: 'student',
  lesson: {
    id: 9,
    student_id: 3,
    material_id: 6,
    title: 'Coffee shop',
    start: '2038-04-04T22:00:00Z',
    duration: 60,
    status: 'planned',
    published: true,
    version: 1,
    call_url: '',
  },
  classroom: { open: false, epoch: 1, relay: false, until: null },
  summary: 'To go — с собой.',
  blocks: [11, 12].map((id) => ({
    id,
    revision_id: id + 10,
    kind: 'text',
    prompt: 'Exercise ' + id,
    options: [],
    assets: [],
    url: '',
    assignment: null,
  })),
};
const key = [1, user.id, user.role, 'lesson', room.lesson.id, 'room'];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show(data?: StudentRoom, blockId = 0, focused = false) {
  vi.stubGlobal(
    'WebSocket',
    class {
      close() {}
    },
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  if (data) client.setQueryData(key, data);
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Room id={9} preview={false} blockId={blockId} focused={focused} back="#works/done" />
      </Account.Provider>
    </QueryClientProvider>,
  );
  return client;
}

it('keeps the common notes before the block strip and returns to the pupil’s local day', () => {
  show(room);
  const notes = screen.getByText(room.summary);
  const strip = screen.getByRole('navigation', { name: 'Блоки урока' });
  expect(notes.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByRole('link', { name: '← Уроки' }).getAttribute('href')).toBe(
    '#calendar/day/2038-04-05',
  );
  expect(screen.queryByText(/Блок по этой ссылке/)).toBeNull();
});

it('keeps the lesson accessible when a linked block disappears and removes the notice when it returns', async () => {
  const client = show({ ...room, blocks: [] }, 11);
  expect(screen.getByText(/Материалы появятся здесь/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'К началу урока' }).getAttribute('href')).toBe('#lesson/9');
  expect(screen.getByRole('link', { name: 'На потом' }).getAttribute('href')).toBe('#bookmarks');
  const scroll = vi.fn();
  await act(async () => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scroll,
    });
    try {
      client.setQueryData(key, room);
      await screen.findByText('Exercise 11');
    } finally {
      if (descriptor) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', descriptor);
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    }
  });
  expect(screen.queryByText(/Блок по этой ссылке/)).toBeNull();
  expect(document.activeElement?.id).toBe('block-11');
  expect(scroll).toHaveBeenCalledOnce();
});

it('offers a calendar or bookmarks on a denied link, then clears the error after retry', async () => {
  vi.spyOn(api, 'GET')
    .mockRejectedValueOnce(new RequestError(404, 'missing', 'Запись недоступна.'))
    .mockResolvedValueOnce({ data: room, response: new Response() });
  show(undefined, 99);
  await screen.findByRole('alert');
  expect(screen.getByRole('link', { name: '← Уроки' }).getAttribute('href')).toBe('#calendar');
  expect(screen.getByRole('link', { name: 'На потом' }).getAttribute('href')).toBe('#bookmarks');
  fireEvent.click(screen.getByRole('button', { name: 'Повторить запрос' }));
  await screen.findByText(room.summary);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText(/Блок по этой ссылке/)).toBeTruthy();
});

it('removes previously visible materials if access is withdrawn during a refresh', async () => {
  const client = show(room);
  expect(screen.getByText(room.summary)).toBeTruthy();
  vi.spyOn(api, 'GET').mockRejectedValueOnce(new RequestError(403, 'denied', 'Нет доступа.'));
  await act(() => client.invalidateQueries({ queryKey: key }));
  await screen.findByRole('alert');
  expect(screen.queryByText(room.summary)).toBeNull();
  expect(screen.queryByRole('article')).toBeNull();
  expect(screen.queryByRole('link', { name: 'На потом' })).toBeNull();
});

it('returns from the end of one assignment to the same list without showing the other materials', () => {
  const first = room.blocks[0]!;
  const work = {
    ...first,
    id: 31,
    lesson_id: 9,
    material_id: 6,
    block_id: first.id,
    block_revision_id: first.revision_id,
    mode: 'homework' as const,
    kind: 'open' as const,
    status: 'accepted' as const,
    version: 1,
    skill: '',
    due: null,
    priority: false,
    retired: false,
    attempts: [],
    hint: null,
    draft: null,
    draft_cleared: false,
    adaptation: null,
  };
  show(
    { ...room, blocks: [{ ...first, kind: 'open', assignment: work }, room.blocks[1]!] },
    first.id,
    true,
  );
  const footer = screen.getByRole('link', { name: 'Вернуться к остальным работам' });
  expect(footer.getAttribute('href')).toBe('#works/done');
  expect(screen.getByRole('link', { name: 'Открыть урок' }).getAttribute('href')).toBe('#lesson/9/11');
  expect(screen.getByRole('button', { name: 'Словарь' })).toBeTruthy();
  expect(screen.queryByText(room.summary)).toBeNull();
  expect(screen.queryByText('Exercise 12')).toBeNull();
});
