import { render, cleanup, screen, act, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { LessonTimer } from './LessonTimer';
import { timerKey, clearTimers } from '../../../shared/lib/timers';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  clearTimers();
  vi.useRealTimers();
});
const mount = (lesson = 1) => render(<LessonTimer teacher={2} lesson={lesson} minutes={1} />);
const click = (label: string) => fireEvent.click(screen.getByRole('button', { name: label }));
const elapsed = () => screen.getByRole('timer').textContent;

it('uses wall time after background sleep, pauses and restores only this lesson', () => {
  let timer = mount();
  click('Запустить таймер');
  vi.setSystemTime(Date.now() + 17_000);
  act(() => window.dispatchEvent(new Event('pageshow')));
  expect(elapsed()).toContain('Осталось 00:43');
  click('Приостановить таймер');
  timer.unmount();
  act(() => vi.advanceTimersByTime(60_000));
  timer = mount(3);
  expect(elapsed()).toContain('Прошло 00:00');
  timer.unmount();
  mount();
  expect(elapsed()).toContain('Прошло 00:17');
  click('Продолжить таймер');
  act(() => vi.advanceTimersByTime(55_000));
  expect(elapsed()).toContain('Прошло 01:12');
  expect(elapsed()).toContain('Осталось 00:00');
  click('Сбросить таймер');
  expect(sessionStorage.getItem(timerKey(2, 1))).toBeNull();
});
it('discards corrupt timer data and removes tab clocks on sign out', () => {
  sessionStorage.setItem(timerKey(2, 1), 'broken');
  mount();
  expect(elapsed()).toContain('Прошло 00:00');
  click('Запустить таймер');
  clearTimers();
  expect(sessionStorage.getItem(timerKey(2, 1))).toBeNull();
});
