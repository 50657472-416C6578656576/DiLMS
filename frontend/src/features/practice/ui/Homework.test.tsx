import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, type Body } from '../../../shared/api/client';
import { hasUnsavedChanges } from '../../../shared/lib/navigation';
import { Homework } from './Homework';
import { HomeworkSettings } from './HomeworkOptions';

afterEach(cleanup);

function fixture() {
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
    skill: 'Travel',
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
        prompt: 'A postcard',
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
  const work = room.blocks[1]?.assignment;
  if (!work) throw Error('Missing homework');
  return { block, room, work };
}

function show(props: ComponentProps<typeof Homework> = fixture()) {
  const client = new QueryClient();
  const view = (current: ComponentProps<typeof Homework>) => (
    <QueryClientProvider client={client}>
      <Homework room={current.room} block={current.block} />
    </QueryClientProvider>
  );
  const { rerender } = render(view(props));
  fireEvent.click(screen.getByText('Дать на дом'));
  return (next: ComponentProps<typeof Homework>) => rerender(view(next));
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const add = (...files: File[]) =>
  fireEvent.change(screen.getByLabelText('Вложения'), { target: { files } });
const photo = (name: string) => new File(['mock'], name, { type: 'image/jpeg' });
const success = { data: {}, response: new Response() };
type IssueRequest = {
  headers: Record<string, string>;
  body: Body<'/api/v2/assignments'>;
  bodySerializer?: (payload: unknown) => FormData;
};

it('can remove a date before assigning homework and names the priority replacement', async () => {
  const post = vi.spyOn(api, 'POST').mockResolvedValue(success);
  show();
  expect(screen.getByText(/Сейчас главное задание · Блок 2 · A postcard/)).toBeTruthy();
  expect(screen.queryByLabelText('Как начать')).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>('Навык или тема').value).toBe('Travel');
  fireEvent.change(screen.getByLabelText('Навык или тема'), { target: { value: 'Past Simple' } });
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
    body: {
      due: null,
      priority: true,
      previous_priority: 16,
      block_revision_id: 12,
      skill: 'Past Simple',
      mode: 'fresh',
    },
  });
});

it('keeps sequential attachments and the original command on retry, then clears the error', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce(success);
  const { room, block } = fixture();
  const update = show();
  add(photo('one.jpg'));
  add(photo('two.jpg'), new File([], 'empty.pdf'));
  expect(screen.getByRole('alert').textContent).toContain('Уберите пустые файлы');
  expect(screen.getByRole('list', { name: 'Файлы к заданию' }).children).toHaveLength(3);
  click('Выдать задание');
  expect(post).not.toHaveBeenCalled();
  click('Убрать empty.pdf');
  click('Выдать задание');
  await screen.findByRole('button', { name: 'Повторить отправку' });
  update({ room, block: { ...block, version: 14 } });
  click('Повторить отправку');
  await screen.findByText('Сохранено');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(hasUnsavedChanges()).toBe(false);
  const first = post.mock.calls[0]?.[1] as IssueRequest | undefined;
  const retry = post.mock.calls[1]?.[1] as IssueRequest | undefined;
  expect(retry?.headers).toEqual(first?.headers);
  expect(retry?.body).toMatchObject({ expected_version: 13 });
  const data = retry?.bodySerializer?.(retry.body);
  if (!(data instanceof FormData)) throw Error('Expected file attachments');
  expect(data.getAll('attachments').map((file) => file instanceof File && file.name)).toEqual([
    'one.jpg',
    'two.jpg',
  ]);
});

it('removing a file after failure starts a new command without the removed file', async () => {
  const post = vi
    .spyOn(api, 'POST')
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce(success);
  show();
  add(photo('one.jpg'));
  click('Выдать задание');
  await screen.findByRole('button', { name: 'Повторить отправку' });
  click('Убрать one.jpg');
  click('Выдать задание');
  await screen.findByText('Сохранено');
  const first = post.mock.calls[0]?.[1] as IssueRequest | undefined;
  const next = post.mock.calls[1]?.[1] as IssueRequest | undefined;
  expect(next?.bodySerializer).toBeUndefined();
  expect(next?.headers).not.toEqual(first?.headers);
});

it('cancels the whole assignment draft, restores focus and releases the leave guard', () => {
  const { room, block } = fixture();
  show({ room, block: { ...block, kind: 'gap' } });
  add(photo('one.jpg'));
  fireEvent.click(screen.getByLabelText('Добавить закрепление'));
  fireEvent.change(screen.getByLabelText('Навык или тема'), { target: { value: 'Changed' } });
  expect(hasUnsavedChanges()).toBe(true);
  click('Отмена');
  const summary = screen.getByText('Дать на дом');
  expect(document.activeElement).toBe(summary);
  expect(summary.closest('details')?.open).toBe(false);
  expect(hasUnsavedChanges()).toBe(false);
  fireEvent.click(summary);
  expect(screen.queryByRole('list')).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>('Добавить закрепление').checked).toBe(false);
  expect(screen.getByLabelText<HTMLInputElement>('Навык или тема').value).toBe('Travel');
});

it('requires a new review after a class answer changes and keeps the chosen date', async () => {
  const { room, block, work } = fixture();
  const active = { ...block, assignment: { ...work, mode: 'classwork' as const, priority: false } };
  const post = vi.spyOn(api, 'POST').mockResolvedValue(success);
  const update = show({ room, block: active });
  expect(screen.getByLabelText<HTMLSelectElement>('Как начать').value).toBe('continue');
  fireEvent.change(screen.getByLabelText('Срок сдачи'), { target: { value: '2037-01-03' } });
  update({
    room,
    block: { ...active, assignment: { ...active.assignment, version: 15, status: 'submitted' } },
  });
  expect(screen.getByText(/Ответ уже сдан/)).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('Работа на уроке изменилась');
  click('Выдать задание');
  expect(post).not.toHaveBeenCalled();
  click('Оставить мой вариант');
  click('Выдать задание');
  await screen.findByText('Сохранено');
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    body: { due: '2037-01-03', mode: 'fresh', source_version: 15 },
  });
});

it('reveals only with confirmation and discards files when the pupil changes', async () => {
  const { room, block } = fixture();
  const hidden = { ...block, visible: false };
  const post = vi.spyOn(api, 'POST').mockResolvedValue(success);
  const update = show({ room, block: hidden });
  add(photo('one.jpg'));
  expect(hasUnsavedChanges()).toBe(true);
  update({ room: { ...room, lesson: { ...room.lesson, student_id: 7 } }, block: hidden });
  expect(hasUnsavedChanges()).toBe(false);
  fireEvent.click(screen.getByText('Дать на дом'));
  expect(screen.queryByRole('list')).toBeNull();
  click('Выдать задание');
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('Открыть скрытый блок ученику'));
  click('Выдать задание');
  await screen.findByText('Сохранено');
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    body: { previous_visible: false, confirm_reveal: true },
  });
  update({ room: { ...room, lesson: { ...room.lesson, status: 'cancelled' } }, block });
  expect(screen.queryByText('Дать на дом')).toBeNull();
});

it('keeps only the edited priority when the deadline changes elsewhere, and allows a cancellation', async () => {
  const { work } = fixture();
  const patch = vi.spyOn(api, 'PATCH').mockResolvedValue(success);
  const client = new QueryClient();
  const view = (due: string, version: number) => (
    <QueryClientProvider client={client}>
      <HomeworkSettings work={{ ...work, version, due }} priority={work.id} />
    </QueryClientProvider>
  );
  const { rerender } = render(view('2037-01-02', 3));
  fireEvent.click(screen.getByText('Срок и приоритет'));
  click('Убрать срок');
  click('Отмена');
  expect(hasUnsavedChanges()).toBe(false);
  fireEvent.click(screen.getByText('Срок и приоритет'));
  expect(screen.getByLabelText<HTMLInputElement>('Срок').value).toBe('2037-01-02');
  fireEvent.click(screen.getByLabelText('Главное задание урока'));
  rerender(view('2037-02-04', 4));
  expect(screen.getByRole('alert').textContent).toContain('04.02.2037');
  click('Оставить мой вариант');
  click('Сохранить');
  await screen.findByText('Сохранено');
  expect(patch.mock.calls[0]?.[1]).toEqual({
    params: { path: { assignment_id: work.id } },
    body: { expected_version: 4, priority: false, previous_priority: work.id },
  });
});
