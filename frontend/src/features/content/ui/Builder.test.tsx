import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../../shared/api/client';
import type { Teacher, Block } from '../api';
import { Controls } from './Builder';
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('sends the original lesson and material when deleting from a stale editor', async () => {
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
