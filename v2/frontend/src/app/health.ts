import { useQuery } from '@tanstack/react-query';
import { api } from '../shared/api/client';

export function useHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: async ({ signal }) => {
      const result = await api.GET('/api/v2/health', {
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      });
      // Both readiness responses (200 and 503) report the two independent checks.
      const health = result.data ?? result.error;
      if (
        !health ||
        typeof health.database !== 'boolean' ||
        typeof health.events !== 'boolean' ||
        !['ok', 'degraded', 'unavailable'].includes(health.status) ||
        (result.response.status === 503) !== (health.status === 'unavailable')
      )
        throw Error('Invalid readiness response');
      return health;
    },
    retry: false,
    refetchInterval: 60_000,
  });
}
