import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../../shared/api/client';
import type { Teacher, Block } from '../api';
import { Builder, Controls } from './Builder';
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const block: Block = {
  id: 11,
  revision_id: 12,
  version: 13,
  kind: 'text',
  prompt: 'Text',
  url: '',
  visible: true,
  minutes: 1,
  options: [],
  assets: [],
  warmup: false,
  skill: '',
  hint: '',
  answer_key: [],
  assignment: null,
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
    published: true,
  },
  blocks: [block],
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

it('sends the original lesson and material when deleting from a stale editor', async () => {
  const erase = vi
    .spyOn(api, 'DELETE')
    .mockRejectedValue(new RequestError(409, 'lesson.changed', 'Тема изменилась'));
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const client = new QueryClient();
  const reload = vi.spyOn(client, 'invalidateQueries');
  render(
    <QueryClientProvider client={client}>
      <Controls room={room} block={block} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText('Удалить'));
  await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  expect(erase).toHaveBeenCalledExactlyOnceWith('/api/v2/blocks/{block_id}', {
    params: {
      path: { block_id: 11 },
      query: { lesson_id: 5, material_id: 7, lesson_version: 8, expected_version: 13 },
    },
  });
  expect(screen.getByRole('alert').textContent).toContain('Тема изменилась');
});

function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

it.each([
  { published: true, label: 'Открыть ученику сразу' },
  { published: false, label: 'Открыть ученику после публикации' },
])(
  'describes visibility for published=$published and keeps the selected answer after deletion',
  async ({ published, label }) => {
    const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Builder room={{ ...room, lesson: { ...room.lesson, published } }} />
      </QueryClientProvider>,
    );
    const visibility = screen.getByRole<HTMLInputElement>('checkbox', { name: label });
    expect(visibility.checked).toBe(false);
    fireEvent.click(visibility);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'choice' } });
    change('Текст блока', 'Choose the verb');
    change('Варианты по одному на строку', '  opens \n\nopen\nopened');
    expect(screen.queryByLabelText('Номера правильных вариантов через пробел')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'open' }));
    change('Варианты по одному на строку', 'open\nopened');
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'open' }).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Добавить блок' }));
    await screen.findByText('Сохранено');
    expect(post).toHaveBeenCalledExactlyOnceWith(
      '/api/v2/materials/{material_id}/blocks',
      expect.objectContaining({
        body: expect.objectContaining({
          kind: 'choice',
          visible: true,
          options: [
            { id: 1, text: 'open', side: null },
            { id: 2, text: 'opened', side: null },
          ],
          answer_key: [1],
        }),
      }),
    );
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByLabelText<HTMLTextAreaElement>('Варианты по одному на строку').value).toBe('');
  },
);

it('edits a multi key from arbitrary option IDs, retaining only unchanged selections', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  const exercise: Block = {
    ...block,
    kind: 'multi',
    options: [
      { id: 25, text: 'one' },
      { id: 37, text: 'two' },
      { id: 48, text: 'three' },
      { id: 64, text: 'four' },
    ],
    answer_key: [37, 64],
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Builder room={room} block={exercise} />
    </QueryClientProvider>,
  );
  const check = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name });
  expect(check('two').checked).toBe(true);
  expect(check('four').checked).toBe(true);
  change('Варианты по одному на строку', 'four\nthree\none');
  expect(check('four').checked).toBe(true);
  expect(check('three').checked).toBe(false);
  fireEvent.click(check('one'));
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить новую редакцию' }));
  await screen.findByText('Сохранено');
  expect(post).toHaveBeenCalledExactlyOnceWith(
    '/api/v2/blocks/{block_id}/revisions',
    expect.objectContaining({
      body: expect.objectContaining({
        kind: 'multi',
        answer_key: [1, 3],
        expected_version: 13,
        previous_visible: true,
      }),
    }),
  );
});

it('preserves the pasted list across choice modes and requires a valid key', () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Builder room={room} />
    </QueryClientProvider>,
  );
  const submit = screen.getByRole('button', { name: 'Добавить блок' });
  const format = screen.getByRole('combobox');
  fireEvent.change(format, { target: { value: 'multi' } });
  change('Текст блока', 'Test');
  change('Варианты по одному на строку', 'one');
  fireEvent.click(submit);
  change('Варианты по одному на строку', 'one\ntwo\nthree');
  fireEvent.click(submit);
  fireEvent.click(screen.getByLabelText('one'));
  fireEvent.click(screen.getByLabelText('two'));
  fireEvent.change(format, { target: { value: 'choice' } });
  expect(screen.getAllByRole('radio')).toHaveLength(3);
  expect(screen.queryByRole('radio', { checked: true })).toBeNull();
  fireEvent.click(submit);
  fireEvent.click(screen.getByLabelText('two'));
  change('Варианты по одному на строку', 'one\nthree');
  expect(screen.queryByRole('radio', { checked: true })).toBeNull();
  fireEvent.click(submit);
  expect(post).not.toHaveBeenCalled();
});

it.each(['order', 'match'])('keeps numeric ordering for %s', async (kind) => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Builder room={room} />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByRole('combobox'), { target: { value: kind } });
  change('Текст блока', 'Test');
  if (kind === 'match') {
    change('Левая колонка по одному на строку', 'one\ntwo');
    change('Правая колонка по одному на строку', 'два\nодин');
    change('Номера пар справа в порядке левой колонки', '2 1');
  } else {
    change('Варианты по одному на строку', 'opened\nit');
    change('Номера правильных вариантов через пробел', '2 1');
  }
  fireEvent.click(screen.getByRole('button', { name: 'Добавить блок' }));
  await screen.findByText('Сохранено');
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    body: { kind, answer_key: kind === 'match' ? [4, 3] : [2, 1] },
  });
});
