export type Clock = { accumulated: number; started: number | null };
export const reset: Clock = { accumulated: 0, started: null };

export function readClock(value: string | null): Clock {
  if (!value) return reset;
  try {
    const { accumulated, started } = JSON.parse(value);
    if (
      Number.isSafeInteger(accumulated) &&
      accumulated >= 0 &&
      (started === null || (Number.isSafeInteger(started) && started >= 0))
    )
      return { accumulated, started };
  } catch {
    // Invalid session data is equivalent to an unused timer.
  }
  return reset;
}

export function elapsed(clock: Clock, now: number) {
  return (
    clock.accumulated +
    (clock.started === null ? 0 : Math.max(0, now - clock.started))
  );
}

export function toggle(clock: Clock, now: number): Clock {
  return clock.started === null
    ? { ...clock, started: now }
    : { accumulated: elapsed(clock, now), started: null };
}

export function minutes(seconds: number) {
  return [Math.floor(seconds / 60), seconds % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}
