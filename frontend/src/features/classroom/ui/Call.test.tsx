import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type * as Transport from '../../../shared/api/client';
import type * as Device from '../../../shared/lib/device';
import type { Live } from '../model/updates';
import { Call } from './Call';

const join = vi.hoisted(() => vi.fn());
vi.mock('../../../shared/api/client', async (original) => ({
  ...(await original<typeof Transport>()),
  api: { POST: join },
}));
vi.mock('../../../shared/lib/device', async (original) => ({
  ...(await original<typeof Device>()),
  claimDevice: async () => () => {},
}));

const room: Live = {
  role: 'student',
  lesson: {
    id: 1,
    title: 'Topic',
    duration: 60,
    student_id: 2,
    material_id: 3,
    call_url: '',
    published: true,
    start: '2027-01-01T10:00:00Z',
    version: 1,
    status: 'planned',
  },
  classroom: { open: true, epoch: 1, relay: false, until: null },
  blocks: [],
  summary: '',
};

function mount() {
  const capture = vi.fn();
  const sockets: { onclose?: () => void }[] = [];
  join.mockResolvedValue({ data: { ticket: 'ticket', config: {} } });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: capture } });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal(
    'WebSocket',
    class {
      onclose?: () => void;
      constructor() {
        sockets.push(this);
      }
      close() {}
    },
  );
  render(<Call room={room} />);
  return { capture, sockets };
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const silent = 'Войти без камеры и микрофона';

it('offers one-click entry without another permission prompt after access is denied', async () => {
  const { capture } = mount();
  capture.mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
  click('Войти в звонок');
  expect((await screen.findByRole('alert')).textContent).toContain('разрешения браузера');
  expect(join).not.toHaveBeenCalled();
  click(silent);
  expect(screen.getByRole('status').textContent).toBe('Подключаемся…');
  await screen.findByText('Этот браузер не поддерживает показ экрана.');
  expect(capture).toHaveBeenCalledOnce();
  expect(join).toHaveBeenCalledOnce();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Ваша камера выключена')).toBeTruthy();
  for (const control of screen.getAllByRole<HTMLInputElement>('checkbox'))
    expect(control.checked).toBe(false);
});

it('keeps the silent choice on reconnect and distinguishes an interrupted call from leaving', async () => {
  const { sockets, capture } = mount();
  click(silent);
  await waitFor(() => expect(sockets).toHaveLength(1));
  act(() => sockets[0]?.onclose?.());
  expect(screen.getByRole('alert').textContent).toContain('Связь прервалась');
  expect(screen.queryByText('Звонок завершён')).toBeNull();
  click('Переподключиться');
  await waitFor(() => expect(sockets).toHaveLength(2));
  expect(capture).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
  click('Завершить звонок');
  expect(screen.getByRole('status').textContent).toBe('Звонок завершён');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('stops a late camera grant after going offline without changing the new call', async () => {
  const { capture, sockets } = mount();
  let grant!: () => void;
  const stop = vi.fn();
  capture.mockReturnValue(
    new Promise((resolve) => {
      grant = () => resolve({ getTracks: () => [{ stop }] });
    }),
  );
  click('Войти в звонок');
  await waitFor(() => expect(capture).toHaveBeenCalledOnce());
  fireEvent(window, new Event('offline'));
  expect(screen.getByRole('alert').textContent).toContain('Нет связи с интернетом');
  click(silent);
  await waitFor(() => expect(sockets).toHaveLength(1));
  await act(async () => grant());
  expect(stop).toHaveBeenCalledOnce();
  expect(join).toHaveBeenCalledOnce();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('recovers blocked remote autoplay and discards a late failure from a replaced stream', async () => {
  const { sockets } = mount();
  click(silent);
  await waitFor(() => expect(sockets).toHaveLength(1));
  const video = screen.getByLabelText<HTMLVideoElement>('Преподаватель');
  const play = vi
    .spyOn(video, 'play')
    .mockRejectedValueOnce(new DOMException('Blocked'))
    .mockResolvedValue(undefined);
  video.srcObject = new MediaStream();
  fireEvent.loadedMetadata(video);
  const retry = 'Начать воспроизведение';
  fireEvent.click(await screen.findByRole('button', { name: retry }));
  await waitFor(() => expect(screen.queryByText(retry)).toBeNull());
  expect(play).toHaveBeenCalledTimes(2);
  let reject!: () => void;
  play.mockReturnValueOnce(
    new Promise((_, fail) => {
      reject = () => fail(new DOMException('Replaced'));
    }),
  );
  fireEvent.loadedMetadata(video);
  video.srcObject = new MediaStream();
  await act(async () => reject());
  expect(screen.queryByText(retry)).toBeNull();
});
