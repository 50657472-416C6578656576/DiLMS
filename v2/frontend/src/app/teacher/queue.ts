import { api, read, type Read } from '../../shared/api/client';
import { useRead } from '../../shared/api/queries';

export type ReviewItem = Read<'/api/v2/review-queue'>['items'][number];

export function useReviewQueue(studentId = 0, cursor = '') {
  return useRead(
    ['review-queue', studentId, cursor],
    (signal) =>
      read(
        api.GET('/api/v2/review-queue', {
          signal,
          params: {
            query: {
              limit: 25,
              ...(studentId ? { student_id: studentId } : {}),
              ...(cursor ? { cursor } : {}),
            },
          },
        }),
      ),
    30_000,
  );
}
