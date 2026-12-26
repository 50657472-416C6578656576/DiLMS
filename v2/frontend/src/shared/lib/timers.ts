// Store only elapsed and start times, never lesson text or credentials.
const prefix = 'dilms:v2:timer:';
export const timerKey = (teacher: number, lesson: number) => prefix + teacher + ':' + lesson;
export function clearTimers() {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const name = sessionStorage.key(i);
      if (name?.startsWith(prefix)) sessionStorage.removeItem(name);
    }
  } catch {
    // Storage can be disabled or unavailable.
  }
}
