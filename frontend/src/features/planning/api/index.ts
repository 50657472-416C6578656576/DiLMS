import { api, read, collect, type Read } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { monthRange } from '../../../shared/lib/time';

export type Lesson = Read<'/api/v2/lessons'>['items'][number];
export type TeacherLesson = Extract<Lesson, { published: boolean }>;
export type People = Pick<
  Read<'/api/v2/students'>['items'][number],
  'id' | 'name' | 'timezone' | 'call_url'
>[];
export function useLessons(student: number, zone: string, month = '') {
  const pupil = useAccount().role === 'student';
  return useRead(
    ['lessons', student, zone, month],
    (signal) =>
      collect((cursor) => {
        const query = { ...(month ? monthRange(month, zone) : {}), ...(cursor ? { cursor } : {}) };
        return student
          ? read(
              api.GET('/api/v2/students/{student_id}/lessons', {
                params: { path: { student_id: student }, query },
                signal,
              }),
            )
          : read(api.GET('/api/v2/lessons', { params: { query }, signal }));
      }),
    pupil ? 30_000 : undefined,
  );
}
export function usePlans(student_id: number) {
  return useRead(['plans', student_id], (signal) =>
    collect((cursor) =>
      read(
        api.GET('/api/v2/students/{student_id}/plans', {
          params: { path: { student_id }, query: cursor ? { cursor } : {} },
          signal,
        }),
      ),
    ),
  );
}
