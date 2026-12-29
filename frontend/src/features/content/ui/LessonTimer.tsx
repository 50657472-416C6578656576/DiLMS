import { tr } from '../../../shared/i18n';
import { useEffect, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { timerKey } from '../../../shared/lib/timers';

type Clock = { elapsed: number; since: number | null };
const initial: Clock = { elapsed: 0, since: null };

function restore(key: string): Clock {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (saved && typeof saved === 'object' && 'elapsed' in saved && 'since' in saved) {
      const { elapsed, since } = saved;
      if (
        typeof elapsed === 'number' &&
        Number.isSafeInteger(elapsed) &&
        elapsed >= 0 &&
        (since === null || (typeof since === 'number' && Number.isSafeInteger(since) && since >= 0))
      ) {
        return { elapsed, since };
      }
    }
  } catch {
    // The timer remains available when the browser restricts storage.
  }
  return initial;
}
const duration = (clock: Clock, time: number) =>
  clock.elapsed + (clock.since === null ? 0 : Math.max(0, time - clock.since));
const pad = (part: number) => String(part).padStart(2, '0');
const display = (seconds: number) => pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60);

export function LessonTimer({
  lesson,
  teacher,
  minutes,
}: {
  lesson: number;
  teacher: number;
  minutes: number;
}) {
  const key = timerKey(teacher, lesson);
  const [clock, setClock] = useState(() => restore(key));
  const [now, setNow] = useState(Date.now);
  const running = clock.since !== null;
  useEffect(() => {
    if (!running) return;
    const paint = () => setNow(Date.now());
    const handle = window.setInterval(paint, 1000);
    window.addEventListener('pageshow', paint);
    document.addEventListener('visibilitychange', paint);
    return () => {
      clearInterval(handle);
      window.removeEventListener('pageshow', paint);
      document.removeEventListener('visibilitychange', paint);
    };
  }, [running]);
  const update = (next: Clock) => {
    setNow(Date.now());
    setClock(next);
    try {
      if (next === initial) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(next));
    } catch {
      // The in-memory clock is independent from tab persistence.
    }
  };
  const elapsed = Math.floor(duration(clock, now) / 1000);
  const action = running
    ? tr('Приостановить таймер')
    : clock.elapsed
      ? tr('Продолжить таймер')
      : tr('Запустить таймер');
  return (
    <section className="paper inline between" role="group" aria-label={tr('Таймер занятия')}>
      <div role="timer" style={{ fontVariantNumeric: 'tabular-nums' }}>
        <div>
          {tr('Прошло ')}
          <b>{display(elapsed)}</b>
        </div>
        <small>
          {tr('Осталось ')}
          {display(Math.max(0, minutes * 60 - elapsed))}
        </small>
      </div>
      <div className="inline">
        <button
          type="button"
          aria-label={action}
          title={action}
          onClick={() => {
            const current = Date.now();
            update(
              running
                ? { elapsed: duration(clock, current), since: null }
                : { ...clock, since: current },
            );
          }}
        >
          {running ? <Pause size={17} /> : <Play size={17} />}
        </button>
        <button
          type="button"
          className="quiet"
          aria-label={tr('Сбросить таймер')}
          title={tr('Сбросить таймер')}
          disabled={!running && !clock.elapsed}
          onClick={() => update(initial)}
        >
          <RotateCcw size={17} />
        </button>
      </div>
    </section>
  );
}
