import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Pronounce } from './Pronounce';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const english = { lang: 'en-GB', localService: true };
function engine() {
  vi.useFakeTimers();
  const synth = Object.assign(new EventTarget(), {
    getVoices: vi.fn((): (typeof english)[] => []),
    speak: vi.fn<(utterance: SpeechSynthesisUtterance) => void>(),
    cancel: vi.fn(),
  });
  vi.stubGlobal('speechSynthesis', synth);
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      constructor(public text: string) {}
    },
  );
  return synth;
}
const click = (name = 'Озвучить «apple»') => fireEvent.click(screen.getByRole('button', { name }));

it('waits for the local voice on first click, then ignores duplicate voice events', () => {
  const synth = engine();
  render(<Pronounce term="apple" />);
  click();
  expect(screen.queryByRole('status')).toBeNull();
  synth.getVoices.mockReturnValue([{ lang: 'en-US', localService: false }, english]);
  act(() => {
    synth.dispatchEvent(new Event('voiceschanged'));
    synth.dispatchEvent(new Event('voiceschanged'));
    vi.advanceTimersByTime(2500);
  });
  expect(synth.speak).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ text: 'apple', voice: english }),
  );
  click('Остановить озвучку');
  expect(synth.cancel).toHaveBeenCalledOnce();
});

it('never uses a remote voice and clears a previous failure immediately on retry', () => {
  const synth = engine();
  synth.getVoices.mockReturnValue([{ lang: 'EN-us', localService: false }]);
  render(<Pronounce term="apple" />);
  click();
  act(() => vi.advanceTimersByTime(2000));
  expect(screen.getByRole('status').textContent).toContain('английский голос');
  expect(synth.speak).not.toHaveBeenCalled();
  click();
  expect(screen.queryByRole('status')).toBeNull();
  synth.getVoices.mockReturnValue([{ lang: 'EN_US', localService: true }]);
  act(() => vi.advanceTimersByTime(2000));
  const utterance = synth.speak.mock.calls[0]![0];
  act(() => utterance.onend?.(new Event('end') as SpeechSynthesisEvent));
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByRole('button', { name: 'Озвучить «apple»' })).toBeTruthy();
});

it('stops pending and active playback when another term takes over or the card closes', () => {
  const synth = engine();
  const view = render(
    <>
      <Pronounce term="apple" />
      <Pronounce term="pear" />
    </>,
  );
  click();
  click('Озвучить «pear»');
  synth.getVoices.mockReturnValue([english]);
  act(() => synth.dispatchEvent(new Event('voiceschanged')));
  expect(synth.speak).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: 'pear' }));
  view.unmount();
  expect(synth.cancel).toHaveBeenCalledOnce();
  act(() => vi.runAllTimers());
  expect(synth.speak).toHaveBeenCalledOnce();
});
