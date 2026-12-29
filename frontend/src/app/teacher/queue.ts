import { api, read, type Read } from '../../shared/api/client';
import { useRead } from '../../shared/api/queries';

export type ReviewItem = Read<'/api/v2/review-queue'>['items'][number];

export function useReviewQueue(
  studentId = 0,
  cursor = '',
  view: 'pending' | 'homework' | 'warmup' | 'all' = 'pending',
) {
  return useRead(
    view === 'pending' ? ['review-queue', studentId, cursor] : ['review-queue', studentId, cursor, view],
    (signal) =>
      read(
        api.GET('/api/v2/review-queue', {
          signal,
          params: {
            query: {
              limit: 25,
              ...(view === 'pending' ? {} : { view }),
              ...(studentId ? { student_id: studentId } : {}),
              ...(cursor ? { cursor } : {}),
            },
          },
        }),
      ),
    30_000,
  );
}
