import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../../shared/api/client';
import { Homework } from './Homework';

afterEach(cleanup);

it('can remove a date before assigning homework and names the priority replacement', async () => {
  const block: ComponentProps<typeof Homework>['block'] = {
    id: 11,
    revision_id: 12,
    version: 13,
    kind: 'open',
    prompt: 'A trip',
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
  const room: ComponentProps<typeof Homework>['room'] = {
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
    blocks: [
      block,
      {
        ...block,
        id: 14,
        revision_id: 15,
        assignment: {
          ...block,
          id: 16,
          lesson_id: 5,
          block_id: 14,
          block_revision_id: 15,
          material_id: 7,
          mode: 'homework',
          status: 'draft',
          due: null,
          draft: null,
          draft_cleared: false,
          priority: true,
          retired: false,
          attempts: [],
          adaptation: null,
        },
      },
    ],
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
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Homework room={room} block={block} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText('Дать на дом'));
  const date = screen.getByLabelText<HTMLInputElement>('Срок сдачи');
  fireEvent.change(date, { target: { value: '2037-02-20' } });
  fireEvent.click(screen.getByRole('button', { name: 'Убрать срок' }));
  expect(date.value).toBe('');
  expect(document.activeElement).toBe(date);
  expect(screen.getByText('Без срока')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Сделать главным вместо предыдущего задания'));
  fireEvent.click(screen.getByRole('button', { name: 'Выдать задание' }));
  await screen.findByText('Сохранено');
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    body: { due: null, priority: true, previous_priority: 16, block_revision_id: 12 },
  });
});
