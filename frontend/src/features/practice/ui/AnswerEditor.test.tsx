import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type * as Transport from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { canLeave } from '../../../shared/lib/navigation';
import type { Assignment } from '../api';
import { AnswerEditor } from './AnswerEditor';
import { attachmentIssue } from './AnswerFiles';

const network = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn() }));
vi.mock('../../../shared/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof Transport>();
  return { ...actual, api: network };
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const pupil: Profile = {
  id: 2,
  student_id: 5,
  role: 'student',
  name: 'Pupil',
  version: 1,
  timezone: 'UTC',
  messenger_url: '',
};
const work: Assignment = {
  id: 9,
  lesson_id: 11,
  material_id: 15,
  block_id: 17,
  block_revision_id: 19,
  version: 22,
  mode: 'homework',
  kind: 'open',
  prompt: 'Describe your trip',
  options: [],
  status: 'draft',
  due: null,
  priority: false,
  hint: null,
  draft: null,
  draft_cleared: false,
  attempts: [],
  assets: [],
  adaptation: null,
  retired: false,
  skill: 'Travel',
};
const photo = (name: string) => new File(['image'], name, { type: 'image/jpeg' });
function show(item = work) {
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Account.Provider value={{ user: pupil, generation: 1 }}>
        <AnswerEditor
          work={item}
          voice={(file, attach) => (
            <button type="button" onClick={() => attach(file ? [] : [new File(['wave'], 'demo.wav')])}>
              {file ? 'Удалить запись' : 'Записать ответ'}
            </button>
          )}
        />
      </Account.Provider>
    </QueryClientProvider>,
  );
}
const add = (...files: File[]) =>
  fireEvent.change(screen.getByLabelText('Вложения'), { target: { files } });
const remove = (name: string) => fireEvent.click(screen.getByRole('button', { name: 'Убрать ' + name }));

it('keeps sequential photo picks and submits only the remaining files in order', async () => {
  network.POST.mockResolvedValue({
    data: { version: 23, status: 'submitted', result: { correct: null } },
  });
  show();
  add(photo('first.jpg'));
  add(photo('second.jpg'), photo('third.jpg'));
  add();
  expect(screen.getAllByRole('listitem')).toHaveLength(3);
  expect(screen.getByText(/Файлы пока только в этой вкладке/)).toBeTruthy();
  remove('second.jpg');
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  expect(canLeave()).toBe(false);
  expect(network.PUT).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Сдать' }));
  await vi.waitFor(() => expect(canLeave()).toBe(true));
  expect(network.POST).toHaveBeenCalledOnce();
  const request = network.POST.mock.calls[0]?.[1];
  const data: FormData = request.bodySerializer(request.body);
  expect(data.getAll('attachments').map((file) => file instanceof File && file.name)).toEqual([
    'first.jpg',
    'third.jpg',
  ]);
});

it('keeps the submitted files visible and locked until an uncertain attempt is resolved', async () => {
  network.GET.mockResolvedValue({ data: work });
  network.POST.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({
    data: { version: 23, status: 'submitted', result: { correct: null } },
  });
  show();
  add(photo('first.jpg'), photo('second.jpg'));
  fireEvent.click(screen.getByRole('button', { name: 'Сдать' }));
  const retry = await screen.findByRole('button', { name: 'Проверить и повторить' });
  expect(screen.getByText(/Отправка пока не подтверждена/)).toBeTruthy();
  const removeFirst = screen.getByRole('button', { name: 'Убрать first.jpg' });
  expect(removeFirst.matches(':disabled')).toBe(true);
  expect(screen.getByLabelText('Вложения').matches(':disabled')).toBe(true);
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  await vi.waitFor(() => expect(network.GET).toHaveBeenCalledOnce());
  fireEvent.click(retry);
  await vi.waitFor(() => expect(network.POST).toHaveBeenCalledTimes(2));
  const [first, second] = network.POST.mock.calls.map((call) => call[1]);
  expect(second.headers).toEqual(first.headers);
  const data: FormData = second.bodySerializer(second.body);
  expect(data.getAll('attachments').map((file) => file instanceof File && file.name)).toEqual([
    'first.jpg',
    'second.jpg',
  ]);
});

it('blocks excess files until the pupil removes them and releases the leave guard after the last removal', () => {
  show();
  add(photo('first.jpg'));
  add(...[2, 3, 4, 5, 6].map((id) => photo(id + '.jpg')));
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Сдать' });
  expect(submit.disabled).toBe(true);
  expect(screen.getByRole('alert').textContent).toContain('не больше пяти');
  remove('6.jpg');
  expect(submit.disabled).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
  for (const id of [2, 3, 4, 5]) remove(id + '.jpg');
  expect(canLeave()).toBe(false);
  remove('first.jpg');
  expect(canLeave()).toBe(true);
  expect(network.POST).not.toHaveBeenCalled();
});

it('checks the combined 10 MiB limit, formats and empty files before submission', () => {
  const pdf = new File([new Uint8Array(10 * 1024 * 1024)], 'note.pdf', { type: 'application/pdf' });
  expect(attachmentIssue([pdf])).toBe('');
  expect(attachmentIssue([pdf, photo('extra.jpg')])).toContain('10 МиБ');
  expect(attachmentIssue([new File([], 'empty.png')])).toContain('пустые');
  expect(attachmentIssue([new File(['text'], 'note.txt')])).toContain('других форматов');
});

it.each(['classwork', 'homework'] as const)(
  'describes a %s recording as local until submitted',
  (mode) => {
    show({ ...work, mode, kind: 'voice' });
    expect(screen.getByText(/Преподаватель услышит запись только после отправки/)).toBeTruthy();
    expect(screen.queryByText('Сохранено')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Записать ответ' }));
    expect(screen.getByRole('status').textContent).toContain('Запись пока только в этой вкладке');
    expect(canLeave()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Удалить запись' }));
    expect(canLeave()).toBe(true);
    expect(network.PUT).not.toHaveBeenCalled();
    expect(network.POST).not.toHaveBeenCalled();
  },
);
