import { useEffect, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import type { Room } from "../types";
import {
  elapsed,
  minutes,
  readClock,
  reset,
  toggle,
  type Clock,
} from "./clock";

export function Timer({ room }: { room: Room }) {
  const { id, duration } = room.lesson;
  return <LessonTimer key={id} id={id} duration={duration} />;
}

function LessonTimer({ id, duration }: { id: number; duration: number }) {
  const key = "dilms:timer:" + id;
  const [clock, setClock] = useState(() => {
    try {
      return readClock(sessionStorage.getItem(key));
    } catch {
      return reset;
    }
  });
  const [now, setNow] = useState(Date.now);
  const running = clock.started !== null;
  const seconds = Math.floor(elapsed(clock, now) / 1000);

  useEffect(() => {
    if (!running) return;
    // The interval only repaints. Wall time includes sleep and background tabs.
    const tick = () => setNow(Date.now());
    const interval = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("pageshow", tick);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("pageshow", tick);
    };
  }, [running]);

  function update(next: Clock) {
    setClock(next);
    setNow(Date.now());
    try {
      if (next === reset) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(next));
    } catch {
      // The timer is still usable in browsers without storage access.
    }
  }

  const action = running
    ? "Приостановить таймер"
    : clock.accumulated
      ? "Продолжить таймер"
      : "Запустить таймер";
  return (
    <div
      className="cr-between"
      role="group"
      aria-label="Таймер занятия"
      style={{ marginBottom: 14 }}
    >
      <div
        role="timer"
        className="cr-muted"
        style={{ fontVariantNumeric: "tabular-nums" }}
      >
        <div>
          Прошло <strong>{minutes(seconds)}</strong>
        </div>
        <div>
          Осталось{" "}
          <strong>{minutes(Math.max(0, duration * 60 - seconds))}</strong>
        </div>
      </div>
      <div className="cr-row">
        <button
          type="button"
          className="cr-button cr-icon"
          aria-label={action}
          title={action}
          onClick={() => update(toggle(clock, Date.now()))}
        >
          {running ? <Pause size={17} /> : <Play size={17} />}
        </button>
        <button
          type="button"
          className="cr-button cr-icon cr-quiet"
          aria-label="Сбросить таймер"
          title="Сбросить таймер"
          disabled={!running && !clock.accumulated}
          onClick={() => update(reset)}
        >
          <RotateCcw size={17} />
        </button>
      </div>
    </div>
  );
}
