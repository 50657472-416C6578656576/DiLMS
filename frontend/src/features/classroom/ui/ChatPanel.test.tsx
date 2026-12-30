import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type * as Transport from '../../../shared/api/client';
import { RequestError } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { hasUnsavedChanges } from '../../../shared/lib/navigation';
import type { Board, Live } from '../model/updates';
import { Classroom } from './Classroom';

const network = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../../shared/api/client', async (original) => ({
  ...(await original<typeof Transport>()),
  api: network,
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const label = 'Текст для вставки касанием';
const empty = { value: '', version: null };
const start = '2027-01-01T10:00:00Z';
const board: Board = { generation: 1, revision: 1, reset: true, changes: [] };

function mount(role: Live['role'] = 'student', open = true, epoch = 1, status = 'planned') {
  const client = new QueryClient();
  const person = { id: 2, name: 'Test', timezone: 'Europe/Moscow', version: 1 };
  const user: Profile =
    role === 'teacher'
      ? {
          ...person,
          role,
          student_id: null,
          studio: {
            name: 'Test',
            teacher: 'Test',
            timezone: 'UTC',
            duration: 60,
            voice_minutes: 2,
            version: 1,
            default_language: 'ru' as const,
            slogan: '',
            mascot: false,
            messenger_url: '',
          },
        }
      : { ...person, role, student_id: 5, voice_minutes: 2, messenger_url: '' };
  const lesson = {
    id: 4,
    student_id: 5,
    material_id: 7,
    title: 'Practice',
    version: 1,
    start,
    duration: 60,
    call_url: '',
    published: true,
    status,
  };
  network.GET.mockImplementation(async (path: string) => ({
    data: path.endsWith('/board') ? board : { items: [], cursor: 0, more: false },
  }));
  function view(open: boolean, epoch: number, generation = 1) {
    const classroom = { open, epoch, relay: false, until: start };
    const room: Live =
      role === 'teacher'
        ? {
            role,
            lesson: { ...lesson, material_version: 1 },
            classroom,
            blocks: [],
            summary: '',
            continuation: '',
            outline: [],
            private_note: '',
            profile_progress: { continuation: empty, revision: empty },
            revision: '',
          }
        : { role, lesson, classroom, blocks: [], summary: '' };
    return (
      <QueryClientProvider client={client}>
        <Account.Provider value={{ user, generation }}>
          <Classroom room={room} connected />
        </Account.Provider>
      </QueryClientProvider>
    );
  }
  const { rerender } = render(view(open, epoch));
  return {
    client,
    change: (open: boolean, epoch: number, generation?: number) =>
      rerender(view(open, epoch, generation)),
  };
}

async function surface() {
  click('Доска');
  const svg = await screen.findByRole('img', { name: 'Общая доска' });
  svg.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 600);
  svg.setPointerCapture = vi.fn();
  return svg;
}

const finger = { pointerId: 1, isPrimary: true, button: 0, clientX: 10, clientY: 15 };

it('hides the empty class from a pupil until the first opening', () => {
  const { change } = mount('student', false, 0);
  expect(screen.queryByRole('region', { name: 'Виртуальный класс' })).toBeNull();
  change(true, 1);
  expect(screen.getByText('Класс открыт')).toBeTruthy();
  expect(screen.getByText(/IP-адрес/).textContent).toContain('13:00');
  expect(button('Чат')).toBeTruthy();
});

it('offers the teacher the first opening without empty history panels', () => {
  mount('teacher', false, 0);
  expect(button('Открыть класс')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Чат' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Доска' })).toBeNull();
  expect(screen.getByText(/Камера и микрофон/)).toBeTruthy();
});

it.each(['teacher', 'student'] as const)(
  'shows history only for a completed class to %s',
  async (role) => {
    mount(role, false, 2, 'completed');
    expect(screen.queryByRole('button', { name: 'Открыть класс' })).toBeNull();
    expect(screen.getByText(/История класса/)).toBeTruthy();
    const svg = await surface();
    expect(svg.getAttribute('data-tool')).toBe('view');
    fireEvent.pointerDown(svg, finger);
    fireEvent.pointerUp(svg, finger);
    expect(screen.queryByLabelText(label)).toBeNull();
    click('Чат');
    await screen.findByRole('log');
    expect(screen.queryByRole('button', { name: 'Отправить' })).toBeNull();
    expect(network.POST).not.toHaveBeenCalled();
  },
);

it('retains both drafts for copying at close, discards locally and never carries over to another opening', async () => {
  const { change } = mount();
  await surface();
  fireEvent.change(screen.getByLabelText(label), { target: { value: 'Local board' } });
  click('Чат');
  fireEvent.change(await screen.findByLabelText('Сообщение'), { target: { value: 'Local chat' } });
  expect(hasUnsavedChanges()).toBe(true);
  change(false, 2);
  expect((await screen.findByDisplayValue<HTMLTextAreaElement>('Local chat')).readOnly).toBe(true);
  click('Удалить черновик');
  click('Подтвердить');
  expect(screen.queryByDisplayValue('Local chat')).toBeNull();
  click('Доска');
  expect((await screen.findByDisplayValue<HTMLTextAreaElement>('Local board')).readOnly).toBe(true);
  change(true, 3);
  expect((await screen.findByLabelText<HTMLInputElement>(label)).value).toBe('');
  expect(hasUnsavedChanges()).toBe(false);
  expect(network.POST).not.toHaveBeenCalled();
});

it('counts whole Unicode characters and reports an oversized chat draft without truncation', async () => {
  mount();
  click('Чат');
  const input = await screen.findByLabelText('Сообщение');
  const text = '🎉'.repeat(2000);
  fireEvent.change(input, { target: { value: text + '!' } });
  expect(screen.getByRole('alert').textContent).toContain('2001');
  expect(button('Отправить').disabled).toBe(true);
  fireEvent.change(input, { target: { value: text } });
  expect(screen.getByText('2000 / 2000')).toBeTruthy();
  expect(button('Отправить').disabled).toBe(false);
  fireEvent.change(input, { target: { value: '' } });
  expect(hasUnsavedChanges()).toBe(false);
});

it('keeps color, position and input across panels and retries the same board command after disconnect', async () => {
  mount('teacher');
  network.POST.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({
    data: { id: 2, revision: 2 },
  });
  const svg = await surface();
  click('Синий');
  click('Текст');
  fireEvent.pointerDown(svg, { ...finger, clientX: 999, clientY: 600 });
  const text = 'a'.repeat(80);
  fireEvent.change(screen.getByLabelText(label), { target: { value: text } });
  click('Чат');
  click('Доска');
  expect(screen.getByDisplayValue(text)).toBeTruthy();
  expect(svg.querySelectorAll('tspan').length).toBe(3);
  expect(Number(svg.querySelector('text')?.getAttribute('x'))).toBeLessThan(210);
  expect(Number(svg.querySelector('text')?.getAttribute('y'))).toBeLessThan(516);
  click('Добавить текст');
  await screen.findByRole('alert');
  expect(network.POST.mock.calls[0]?.[1].body).toEqual({
    kind: 'text',
    payload: { color: 'blue', at: [999, 600], text },
    epoch: 1,
    expected_role: 'teacher',
    after: 1,
    generation: 1,
  });
  click('Чат');
  click('Доска');
  click('Повторить запрос');
  await waitFor(() => expect(hasUnsavedChanges()).toBe(false));
  expect(network.POST).toHaveBeenCalledTimes(2);
  expect(network.POST.mock.calls[1]).toEqual(network.POST.mock.calls[0]);
  expect(screen.queryByDisplayValue(text)).toBeNull();
});

it('still supports direct touch placement and never replays text after the board is cleared', async () => {
  const { client } = mount();
  network.POST.mockRejectedValueOnce(new Error('Offline'));
  const svg = await surface();
  fireEvent.change(screen.getByLabelText(label), { target: { value: 'Review' } });
  fireEvent.pointerDown(svg, finger);
  fireEvent.pointerUp(svg, finger);
  await screen.findByRole('alert');
  expect(network.POST.mock.calls[0]?.[1].body.payload).toEqual({
    color: 'ink',
    text: 'Review',
    at: [10, 15],
  });
  network.GET.mockResolvedValue({ data: { ...board, generation: 2, revision: 2 } });
  await act(async () => {
    await client.invalidateQueries();
  });
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(screen.getByDisplayValue('Review')).toBeTruthy();
  expect(button('Добавить текст').disabled).toBe(true);
  click('Выбрать верхний левый угол');
  expect(button('Добавить текст').disabled).toBe(false);
  expect(network.POST).toHaveBeenCalledTimes(1);
});

it('saves long strokes through the actual endpoint, ignores other pointers and cancels capture loss', async () => {
  mount();
  const svg = await surface();
  network.POST.mockResolvedValue({ data: { id: 2, revision: 2 } });
  expect(screen.queryByRole('button', { name: 'Очистить доску' })).toBeNull();
  fireEvent.pointerDown(svg, finger);
  fireEvent.lostPointerCapture(svg, finger);
  fireEvent.pointerUp(svg, finger);
  fireEvent.pointerDown(svg, finger);
  fireEvent.pointerUp(svg, { ...finger, pointerId: 2 });
  expect(network.POST).not.toHaveBeenCalled();
  for (let i = 11; i < 270; i++) fireEvent.pointerMove(svg, { ...finger, clientX: i });
  fireEvent.pointerUp(svg, { ...finger, clientX: 900, clientY: 540 });
  await waitFor(() => expect(network.POST).toHaveBeenCalledTimes(1));
  const { points } = network.POST.mock.calls[0]?.[1].body.payload;
  expect(points.length).toBe(256);
  expect(points[0]).toEqual([10, 15]);
  expect(points.at(-1)).toEqual([900, 540]);
});

it('binds teacher clear confirmation to the visible revision and only undoes own marks', async () => {
  const { client } = mount('teacher');
  const mine = { id: 2, mine: true, kind: 'stroke', payload: { color: 'ink', points: [[20, 10]] } };
  network.GET.mockResolvedValue({ data: { ...board, revision: 2, changes: [mine] } });
  const svg = await surface();
  expect(svg.querySelector('polyline')?.getAttribute('points')).toBe('20,10 20,10');
  click('Очистить доску');
  expect(screen.getByRole('dialog')).toBeTruthy();
  network.GET.mockResolvedValue({
    data: { ...board, revision: 3, changes: [mine, { ...mine, id: 3, mine: false }] },
  });
  await act(async () => {
    await client.invalidateQueries();
  });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(network.POST).not.toHaveBeenCalled();
  click('Отменить моё действие');
  await waitFor(() => expect(network.POST).toHaveBeenCalledOnce());
  expect(network.POST.mock.calls[0]?.[1].body).toMatchObject({
    kind: 'undo',
    payload: { target: 2 },
    after: 3,
  });
});

it('shows earlier messages when requesting history from the bottom and drops them on access loss', async () => {
  mount();
  const row = (id: number) => ({
    id,
    created_at: start,
    revision: id,
    text: 'Message ' + id,
    mine: false,
  });
  network.GET.mockResolvedValueOnce({ data: { items: [row(4)], cursor: 4, more: true } });
  click('Чат');
  const log = await screen.findByRole('log');
  Object.defineProperties(log, {
    clientHeight: { value: 100 },
    scrollHeight: { get: () => log.childElementCount * 60 },
  });
  const first = log.firstElementChild!;
  Object.defineProperties(first, {
    offsetTop: { get: () => Array.from(log.children).indexOf(first) * 60 },
    offsetHeight: { value: 60 },
  });
  network.GET.mockResolvedValueOnce({ data: { items: [row(2), row(3)], cursor: 4, more: true } });
  click('Раньше');
  await screen.findByText('Message 2');
  expect(log.scrollTop).toBe(80);
  const denied = new RequestError(403, 'denied', 'Нет доступа');
  network.GET.mockRejectedValue(denied);
  click('Раньше');
  await screen.findByText('Нет доступа');
  expect(screen.queryByText('Message 2')).toBeNull();
  expect(screen.queryByRole('log')).toBeNull();
});

it('reloads chat once from the start when the server rejects an old cursor, retaining the local draft', async () => {
  const { client } = mount();
  click('Чат');
  fireEvent.change(await screen.findByLabelText('Сообщение'), { target: { value: 'Local draft' } });
  network.GET.mockRejectedValueOnce(new RequestError(409, 'chat.reset', 'Перечитайте чат'));
  await act(async () => {
    await client.invalidateQueries();
  });
  expect(network.GET).toHaveBeenCalledTimes(3);
  expect(network.GET.mock.lastCall?.[1].params.query).toBeUndefined();
  expect(screen.getByDisplayValue('Local draft')).toBeTruthy();
});

it('keeps quick strokes in order through a lost first response and preserves the retry key', async () => {
  mount();
  const svg = await surface();
  let disconnect!: () => void;
  network.POST.mockReturnValueOnce(
    new Promise((_, reject) => {
      disconnect = () => reject(new Error('Offline'));
    }),
  ).mockResolvedValue({ data: { id: 2, revision: 2 } });
  for (const clientX of [10, 20]) {
    fireEvent.pointerDown(svg, { ...finger, clientX });
    fireEvent.pointerUp(svg, { ...finger, clientX });
  }
  expect(network.POST).toHaveBeenCalledOnce();
  expect(svg.querySelectorAll('polyline').length).toBe(2);
  await act(async () => disconnect());
  click('Повторить запрос');
  await waitFor(() => expect(hasUnsavedChanges()).toBe(false));
  expect(network.POST).toHaveBeenCalledTimes(3);
  expect(network.POST.mock.calls[0]).toEqual(network.POST.mock.calls[1]);
  expect(network.POST.mock.calls[2]?.[1].body.payload.points).toEqual([[20, 15]]);
  expect(network.POST.mock.calls[2]?.[1].headers).not.toEqual(network.POST.mock.calls[1]?.[1].headers);
});
