import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RequestError } from '../../../shared/api/client';
import { claimDevice } from '../../../shared/lib/device';
import { toVoice } from '../../../shared/lib/wave';
import { Voice } from './Voice';

vi.mock(import('../../../shared/lib/device'), async (original) => ({
  ...(await original()),
  claimDevice: vi.fn(),
}));
vi.mock(import('../../../shared/lib/wave'), async (original) => ({
  ...(await original()),
  toVoice: vi.fn(),
}));

const attach = vi.fn();
const onBusyChange = vi.fn();
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const clip = new File([new Uint8Array(32044)], 'answer.wav');
const view = (minutes = 1, file?: File) => (
  <Voice file={file} minutes={minutes} onBusyChange={onBusyChange} attach={attach} />
);
const capture = vi.fn();
const makeStream = () => {
  const track = { stop: vi.fn() };
  return { track, getTracks: () => [track] };
};
class Recorder {
  state = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable?: (event: { data: Blob }) => void;
  onstop?: () => void;
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['recording']) });
    this.onstop?.();
  }
}

beforeEach(() => {
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: capture } });
  vi.stubGlobal('MediaRecorder', Recorder);
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:clip', revokeObjectURL: vi.fn() });
  vi.mocked(toVoice).mockResolvedValue(clip);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it('keeps the previous draft after a busy microphone and a cancelled re-recording', async () => {
  vi.stubGlobal('navigator', { locks: {}, mediaDevices: { getUserMedia: capture } });
  const release = vi.fn();
  const stream = makeStream();
  vi.mocked(claimDevice)
    .mockRejectedValueOnce(new RequestError(409, 'device.busy', 'Занято'))
    .mockResolvedValueOnce(release);
  capture.mockResolvedValueOnce(stream);
  render(view(1, clip));
  click('Перезаписать');
  expect((await screen.findByRole('alert')).textContent).toContain('Завершите звонок');
  expect(screen.getByRole('alert').textContent).toContain('осталась прежняя запись');
  expect(capture).not.toHaveBeenCalled();
  click('Перезаписать');
  await screen.findByRole('timer');
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => {
    click('Оставить прежнюю запись');
  });
  expect(stream.track.stop).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  expect(toVoice).not.toHaveBeenCalled();
  expect(attach).not.toHaveBeenCalled();
  expect(screen.getByRole('link', { name: 'Скачать черновик' }).getAttribute('href')).toBe('blob:clip');
});

it('can pick the same audio again after failure and ignores a cancelled conversion that finishes late', async () => {
  const source = new File(['sound'], 'voice.mp3', { type: 'audio/mpeg' });
  let done!: (file: File) => void;
  vi.mocked(toVoice)
    .mockRejectedValueOnce(new Error('voice.empty'))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        done = resolve;
      }),
    );
  render(view(1, clip));
  const pick = () => {
    const input = screen.getByLabelText('Или загрузите аудио');
    const open = vi.spyOn(input, 'click');
    click('Выбрать аудиофайл');
    expect(open).toHaveBeenCalledOnce();
    fireEvent.change(input, { target: { files: [source] } });
  };
  pick();
  expect((await screen.findByRole('alert')).textContent).toContain('Запись пустая');
  expect(attach).not.toHaveBeenCalled();
  pick();
  expect(screen.queryByRole('alert')).toBeNull();
  click('Оставить прежнюю запись');
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  pick();
  await waitFor(() => expect(attach).toHaveBeenCalledWith([clip]));
  await act(async () => done(new File(['late'], 'other.wav')));
  expect(attach).toHaveBeenCalledOnce();
  expect(toVoice).toHaveBeenCalledTimes(3);
});

it('cancels the permission prompt immediately and discards late tracks without touching a new lease', async () => {
  const first = vi.fn();
  const second = vi.fn();
  vi.mocked(claimDevice).mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  const oldStream = makeStream();
  const active = makeStream();
  let grant!: (stream: typeof oldStream) => void;
  capture
    .mockReturnValueOnce(
      new Promise((resolve) => {
        grant = resolve;
      }),
    )
    .mockResolvedValueOnce(active);
  render(view());
  click('Записать ответ');
  await waitFor(() => expect(capture).toHaveBeenCalledOnce());
  expect(onBusyChange).toHaveBeenLastCalledWith(true);
  click('Отмена');
  expect(first).toHaveBeenCalledOnce();
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  click('Записать ответ');
  await screen.findByRole('timer');
  await act(async () => grant(oldStream));
  expect(oldStream.track.stop).toHaveBeenCalledOnce();
  expect(first).toHaveBeenCalledOnce();
  expect(second).not.toHaveBeenCalled();
  expect(active.track.stop).not.toHaveBeenCalled();
  expect(attach).not.toHaveBeenCalled();
  click('Остановить запись');
  await waitFor(() => expect(attach).toHaveBeenCalledWith([clip]));
  expect(active.track.stop).toHaveBeenCalledOnce();
  expect(second).toHaveBeenCalledOnce();
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
});

it('returns a lease granted after cancellation without even asking for the microphone', async () => {
  const release = vi.fn();
  let grant!: (unlock: () => void) => void;
  vi.mocked(claimDevice).mockReturnValueOnce(
    new Promise((resolve) => {
      grant = resolve;
    }),
  );
  render(view());
  click('Записать ответ');
  click('Отмена');
  await act(async () => grant(release));
  expect(release).toHaveBeenCalledOnce();
  expect(capture).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('uses the original timer and finishes at the configured limit when the live setting changes', async () => {
  vi.useFakeTimers();
  const release = vi.fn();
  const stream = makeStream();
  vi.mocked(claimDevice).mockResolvedValueOnce(release);
  capture.mockResolvedValueOnce(stream);
  const { rerender } = render(view());
  await act(async () => {
    click('Записать ответ');
  });
  expect(screen.getByRole('timer').textContent).toBe('0:00 / 1:00');
  rerender(view(2));
  expect(screen.getByText(/Сейчас можно отправить до 2 мин/)).toBeTruthy();
  act(() => vi.advanceTimersByTime(59000));
  expect(screen.getByRole('timer').textContent).toBe('0:59 / 1:00');
  expect(stream.track.stop).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(stream.track.stop).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
  expect(toVoice).toHaveBeenCalledWith(expect.any(Blob), 1, true);
  expect(attach).toHaveBeenCalledWith([clip]);
});

it('stops recording on unmount and never attaches the interrupted clip', async () => {
  const release = vi.fn();
  const stream = makeStream();
  vi.mocked(claimDevice).mockResolvedValueOnce(release);
  capture.mockResolvedValueOnce(stream);
  const { unmount } = render(view());
  click('Записать ответ');
  await screen.findByRole('timer');
  await act(async () => unmount());
  expect(stream.track.stop).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
  expect(attach).not.toHaveBeenCalled();
  expect(toVoice).not.toHaveBeenCalled();
});

it('checks the lock and releases it on pause, end, page hide, app switch and playback failure', async () => {
  const players: Player[] = [];
  class Player {
    currentTime = 0;
    ended = false;
    onended?: () => void;
    onerror?: () => void;
    play = vi.fn(async () => {});
    pause = vi.fn();
    load = vi.fn();
    removeAttribute = vi.fn();
    constructor() {
      players.push(this);
    }
  }
  vi.stubGlobal('Audio', Player);
  const release = vi.fn();
  vi.mocked(claimDevice).mockRejectedValueOnce(new Error('busy')).mockResolvedValue(release);
  render(view(1, clip));
  click('Прослушать перед отправкой');
  expect((await screen.findByRole('alert')).textContent).toContain('Для приватности записи');
  expect(players).toHaveLength(0);
  await act(async () => {
    click('Прослушать перед отправкой');
  });
  expect(players[0]?.play).toHaveBeenCalledOnce();
  players[0]!.currentTime = 0.6;
  click('Приостановить прослушивание');
  expect(players[0]?.pause).toHaveBeenCalledOnce();
  expect(players[0]?.removeAttribute).toHaveBeenCalledWith('src');
  expect(release).toHaveBeenCalledOnce();
  await act(async () => {
    click('Прослушать перед отправкой');
  });
  expect(players[1]?.currentTime).toBe(0.6);
  players[1]!.ended = true;
  act(() => players[1]?.onended?.());
  expect(release).toHaveBeenCalledTimes(2);
  await act(async () => {
    click('Прослушать перед отправкой');
  });
  expect(players[2]?.currentTime).toBe(0);
  fireEvent(window, new Event('pagehide'));
  expect(release).toHaveBeenCalledTimes(3);
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  await act(async () => {
    click('Прослушать перед отправкой');
  });
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  expect(players[3]?.pause).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledTimes(4);
  hidden.mockReturnValue(false);
  await act(async () => {
    click('Прослушать перед отправкой');
  });
  act(() => players[3]?.onerror?.());
  expect(screen.queryByRole('alert')).toBeNull();
  act(() => players[4]?.onerror?.());
  expect(screen.getByRole('alert').textContent).toContain('Не удалось воспроизвести');
  expect(release).toHaveBeenCalledTimes(5);
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  expect(screen.getByRole('button', { name: 'Перезаписать' }).matches(':disabled')).toBe(false);
});

it('releases pending playback on file removal without starting sound', async () => {
  let grant!: (unlock: () => void) => void;
  const release = vi.fn();
  vi.mocked(claimDevice).mockReturnValueOnce(
    new Promise((resolve) => {
      grant = resolve;
    }),
  );
  const player = vi.fn();
  vi.stubGlobal('Audio', player);
  const { rerender } = render(view(1, clip));
  click('Прослушать перед отправкой');
  expect(onBusyChange).toHaveBeenLastCalledWith(true);
  rerender(view());
  await act(async () => grant(release));
  expect(player).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledOnce();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:clip');
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
});

it('guards submission during conversion and when a reduced limit excludes an existing WAV', async () => {
  const long = new File([new Uint8Array(32000 * 61 + 44)], 'answer.wav');
  let done!: (file: File) => void;
  vi.mocked(toVoice).mockReturnValueOnce(
    new Promise((resolve) => {
      done = resolve;
    }),
  );
  const { rerender } = render(view(2, clip));
  fireEvent.change(screen.getByLabelText('Или загрузите аудио'), { target: { files: [long] } });
  expect(toVoice).toHaveBeenCalledWith(long, 2, false);
  expect(onBusyChange).toHaveBeenLastCalledWith(true);
  await act(async () => done(long));
  expect(attach).toHaveBeenCalledWith([long]);
  rerender(view(2, long));
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  rerender(view(1, long));
  expect(screen.getByRole('alert').textContent).toContain('длиннее нового лимита');
  expect(onBusyChange).toHaveBeenLastCalledWith(true);
  click('Удалить запись');
  expect(attach).toHaveBeenLastCalledWith([]);
  rerender(view());
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
});
