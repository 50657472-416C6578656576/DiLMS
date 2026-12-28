import { useEffect, useReducer } from 'react';
import type { Read } from '../../shared/api/client';

export type Meeting = Read<'/api/v2/home'>['lessons'][number];

// React Query can retain an identical response across a lesson boundary.
export function useLessonClock(lessons: Meeting[] | undefined) {
  const [revision, tick] = useReducer((value: number) => value + 1, 0);
  const now = Date.now();
  let next = Infinity;
  for (const lesson of lessons ?? []) {
    if (lesson.status !== 'planned') continue;
    const start = Date.parse(lesson.start);
    const end = start + lesson.duration * 60_000;
    if (end > now) next = Math.min(next, start > now ? start : end);
  }
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(tick, Math.min(2_000_000_000, next - Date.now()));
    return () => clearTimeout(timer);
  }, [next, revision]);
  return now;
}

export function nextStudent(lessons: Meeting[], active: Set<number>, now: number) {
  let nearest = Infinity;
  let id = 0;
  for (const lesson of lessons) {
    if (lesson.status !== 'planned' || !active.has(lesson.student_id)) continue;
    const start = Date.parse(lesson.start);
    if (start + lesson.duration * 60_000 > now && start < nearest) {
      nearest = start;
      id = lesson.student_id;
    }
  }
  return id;
}
