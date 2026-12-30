import { takeInitialSession } from '../../../shared/api/initialSession';
import { api, read, collect, type Read } from '../../../shared/api/client';

export async function inspect(): Promise<{
  session: Read<'/api/v2/session'>;
  user: Read<'/api/v2/me'> | null;
}> {
  const session = takeInitialSession() ?? (await read(api.GET('/api/v2/session')));
  const user = session.authenticated ? await read(api.GET('/api/v2/me')) : null;
  return { session, user };
}
export const listStudents = (signal: AbortSignal, archived = false) =>
  collect((cursor) =>
    read(
      api.GET('/api/v2/students', {
        signal,
        params: { query: { archived, ...(cursor ? { cursor } : {}) } },
      }),
    ),
  );
export type Student = Read<'/api/v2/students/{student_id}'>;
export const fetchCard = (student_id: number, signal: AbortSignal) =>
  read(api.GET('/api/v2/students/{student_id}', { params: { path: { student_id } }, signal }));
export async function logout() {
  await api.DELETE('/api/v2/session');
}
