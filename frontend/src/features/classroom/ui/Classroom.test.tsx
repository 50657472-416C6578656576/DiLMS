import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type * as Transport from '../../../shared/api/client';
import type * as Device from '../../../shared/lib/device';
import { Account, type Profile } from '../../../shared/api/queries';
import type { Live } from '../model/updates';
import { Classroom } from './Classroom';
import { Call } from './Call';

const network = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('../../../shared/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof Transport>()),
  api: network,
}));
vi.mock('../../../shared/lib/device', async (importOriginal) => ({
  ...(await importOriginal<typeof Device>()),
  claimDevice: async () => () => {},
}));

const user: Profile = {
  id: 2,
  student_id: 5,
  role: 'student',
  name: 'Pupil',
  version: 1,
  timezone: 'UTC',
  messenger_url: '',
};
const room: Extract<Live, { role: 'student' }> = {
  role: 'student',
  lesson: {
    id: 4,
    title: 'Topic',
    duration: 60,
    student_id: 5,
    material_id: 7,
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

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
function mount() {
  const client = new QueryClient();
  const view = (id: number, epoch: number, generation: number) => (
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation }}>
        <Classroom
          connected
          room={{ ...room, lesson: { ...room.lesson, id }, classroom: { ...room.classroom, epoch } }}
        />
      </Account.Provider>
    </QueryClientProvider>
  );
  const { rerender } = render(view(4, 1, 1));
  click('Чат');
  return (id: number, epoch: number, generation: number) => rerender(view(id, epoch, generation));
}

it('keeps chat input and a failed send key across board switches, clears on success', async () => {
  network.GET.mockImplementation(async (path: string) => ({
    data: path.endsWith('/board')
      ? { changes: [], generation: 1, revision: 1, reset: true }
      : { items: [], cursor: 0, more: false },
  }));
  network.POST.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({ data: { id: 9 } });
  const refresh = mount();
  const input = await screen.findByLabelText('Сообщение');
  fireEvent.change(input, { target: { value: 'New message' } });
  click('Доска');
  expect(await screen.findByLabelText('Общая доска')).toBeTruthy();
  refresh(4, 1, 1);
  expect(screen.queryByRole('textbox', { name: 'Сообщение' })).toBeNull();
  click('Чат');
  expect(screen.getByDisplayValue('New message')).toBe(input);
  click('Отправить');
  await screen.findByRole('alert');
  click('Доска');
  click('Чат');
  click('Повторить отправку');
  await waitFor(() => expect(screen.queryByDisplayValue('New message')).toBeNull());
  expect(network.POST).toHaveBeenCalledTimes(2);
  expect(network.POST.mock.calls[0]).toEqual(network.POST.mock.calls[1]);
});

it('clears unsent text and cached history when lesson, class epoch or account session changes', async () => {
  const item = { id: 1, text: 'Old message', revision: 1, mine: true, created_at: '2027-01-01' };
  network.GET.mockResolvedValue({ data: { items: [item], cursor: 1, more: false } });
  const change = mount();
  for (const [lesson, epoch, generation] of [
    [4, 3, 1],
    [7, 3, 1],
    [7, 3, 2],
  ] as const) {
    await screen.findByText('Old message');
    const input = screen.getByLabelText('Сообщение');
    fireEvent.change(input, { target: { value: 'Private draft' } });
    change(lesson, epoch, generation);
    expect(screen.queryByText('Old message')).toBeNull();
    expect(screen.queryByDisplayValue('Private draft')).toBeNull();
  }
  expect((await screen.findByLabelText<HTMLTextAreaElement>('Сообщение')).value).toBe('');
});

class Track {
  readyState = 'live';
  enabled = true;
  onended?: () => void;
  constructor(public kind: string) {}
  stop() {
    this.readyState = 'ended';
  }
  end() {
    this.stop();
    this.onended?.();
  }
}
class Stream {
  constructor(public tracks: Track[] = []) {}
  getTracks() {
    return this.tracks;
  }
  getAudioTracks() {
    return this.tracks.filter((track) => track.kind === 'audio');
  }
  getVideoTracks() {
    return this.tracks.filter((track) => track.kind === 'video');
  }
}

function call(getUserMedia: () => Promise<Stream>, getDisplayMedia?: () => Promise<Stream>) {
  network.POST.mockResolvedValue({ data: { ticket: 'ticket', config: {} } });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia, getDisplayMedia } });
  vi.stubGlobal('MediaStream', Stream);
  vi.stubGlobal(
    'WebSocket',
    class {
      close() {}
    },
  );
  render(<Call room={room} />);
  return {
    mic: screen.getByLabelText<HTMLInputElement>('Микрофон'),
    camera: screen.getByLabelText<HTMLInputElement>('Камера'),
  };
}

it('stops tracks deselected while waiting for permission and hides unsupported sharing', async () => {
  const mic = new Track('audio');
  const camera = new Track('video');
  let allow!: (stream: Stream) => void;
  const capture = vi.fn(
    () =>
      new Promise<Stream>((resolve) => {
        allow = resolve;
      }),
  );
  const controls = call(capture);
  click('Войти в звонок');
  await waitFor(() => expect(capture).toHaveBeenCalled());
  fireEvent.click(controls.mic);
  await act(async () => allow(new Stream([mic, camera])));
  expect(mic.readyState).toBe('ended');
  expect(camera.readyState).toBe('live');
  expect(controls.mic.checked).toBe(false);
  expect(controls.camera.checked).toBe(true);
  expect(screen.queryByText('Показать экран')).toBeNull();
  click('Завершить звонок');
  expect(camera.readyState).toBe('ended');
});

it('requests a missing device on demand, keeps the check off on failure and reacts to a lost track', async () => {
  const mic = new Track('audio');
  const capture = vi
    .fn<() => Promise<Stream>>()
    .mockResolvedValueOnce(new Stream())
    .mockResolvedValueOnce(new Stream([mic]));
  const controls = call(capture);
  fireEvent.click(controls.mic);
  fireEvent.click(controls.camera);
  click('Войти в звонок');
  await waitFor(() => expect(network.POST).toHaveBeenCalledTimes(1));
  expect(capture).not.toHaveBeenCalled();
  fireEvent.click(controls.mic);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(capture).toHaveBeenCalledWith({ audio: true, video: false });
  expect(controls.mic.checked).toBe(false);
  fireEvent.click(controls.mic);
  await waitFor(() => expect(controls.mic.checked).toBe(true));
  await act(async () => mic.end());
  expect(controls.mic.checked).toBe(false);
});

it('pauses the camera for the display and restores it when the browser ends sharing', async () => {
  const camera = new Track('video');
  const display = new Track('video');
  const controls = call(
    async () => new Stream([new Track('audio'), camera]),
    async () => new Stream([display]),
  );
  click('Войти в звонок');
  fireEvent.click(await screen.findByRole('button', { name: 'Показать экран' }));
  await screen.findByText('Остановить показ');
  expect(controls.camera.checked).toBe(false);
  expect(camera.enabled).toBe(false);
  await act(async () => display.end());
  expect(camera.enabled).toBe(true);
  expect(controls.camera.checked).toBe(true);
  expect(screen.getByText('Показать экран')).toBeTruthy();
});

it('allows muting while the screen picker is open and stops a late stream after leaving', async () => {
  const mic = new Track('audio');
  const display = new Track('video');
  let allow!: (stream: Stream) => void;
  const picker = new Promise<Stream>((resolve) => {
    allow = resolve;
  });
  const controls = call(
    async () => new Stream([mic, new Track('video')]),
    () => picker,
  );
  click('Войти в звонок');
  fireEvent.click(await screen.findByRole('button', { name: 'Показать экран' }));
  fireEvent.click(controls.mic);
  await waitFor(() => expect(controls.mic.checked).toBe(false));
  expect(mic.readyState).toBe('ended');
  click('Завершить звонок');
  await act(async () => allow(new Stream([display])));
  expect(display.readyState).toBe('ended');
  expect(screen.queryByText('Остановить показ')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('sends the real state only after the new track is accepted by the peer connection', async () => {
  const first = new Track('audio');
  const second = new Track('audio');
  const capture = vi
    .fn<() => Promise<Stream>>()
    .mockResolvedValueOnce(new Stream([first]))
    .mockResolvedValueOnce(new Stream([second]));
  const controls = call(capture);
  const send = vi.fn();
  class Socket {
    static OPEN = 1;
    static current?: Socket;
    readyState = 1;
    onmessage?: (event: { data: string }) => void;
    send = send;
    close() {}
    constructor() {
      Socket.current = this;
    }
  }
  vi.stubGlobal('WebSocket', Socket);
  const replaceTrack = vi
    .fn()
    .mockRejectedValueOnce(new Error('Cannot replace'))
    .mockResolvedValue(undefined);
  vi.stubGlobal(
    'RTCPeerConnection',
    class {
      getTransceivers() {
        return [{ receiver: { track: { kind: 'audio' } }, sender: { replaceTrack } }];
      }
      close() {}
    },
  );
  fireEvent.click(controls.mic);
  fireEvent.click(controls.camera);
  click('Войти в звонок');
  await waitFor(() => expect(Socket.current?.onmessage).toBeTruthy());
  const peer = '1'.repeat(32);
  await act(async () => Socket.current?.onmessage?.({ data: JSON.stringify({ type: 'ready', peer }) }));
  fireEvent.click(controls.mic);
  await screen.findByRole('alert');
  expect(first.readyState).toBe('ended');
  expect(controls.mic.checked).toBe(false);
  expect(JSON.parse(send.mock.lastCall![0]).mic).toBe(false);
  fireEvent.click(controls.mic);
  await waitFor(() => expect(controls.mic.checked).toBe(true));
  expect(replaceTrack).toHaveBeenLastCalledWith(second);
  expect(JSON.parse(send.mock.lastCall![0])).toEqual({
    type: 'media',
    peer,
    mic: true,
    camera: false,
    screen: false,
    sound: false,
  });
  await act(async () => second.end());
  expect(JSON.parse(send.mock.lastCall![0]).mic).toBe(false);
});
