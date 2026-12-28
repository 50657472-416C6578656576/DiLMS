import { createContext, useContext } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RequestError, type Read } from './client';

export type Profile = Read<'/api/v2/me'>;
export type Session = Read<'/api/v2/session'>;
export const Account = createContext<{ user: Profile; generation: number } | null>(null);
export function useAccount() {
  const data = useContext(Account);
  if (!data) throw Error('Missing session');
  return data.user;
}
export function useScope() {
  const data = useContext(Account);
  if (!data) throw Error('Missing session');
  return [data.generation, data.user.id, data.user.role] as const;
}
// Keep open editors through a failed background refresh, but never after loss of access.
export function availableData<T>(query: { data: T | undefined; error: unknown }) {
  return query.error instanceof RequestError && query.error.denied ? undefined : query.data;
}
export function useRead<T>(
  key: readonly unknown[],
  fetcher: (signal: AbortSignal) => Promise<T>,
  interval?: number,
  enabled = true,
) {
  const scope = useScope();
  return useQuery({
    queryKey: [...scope, ...key],
    enabled,
    queryFn: ({ signal }) => fetcher(signal),
    refetchInterval: (query) =>
      query.state.error instanceof RequestError && query.state.error.denied
        ? false
        : (interval ?? false),
    retry: false,
  });
}
export function useRefresh() {
  const client = useQueryClient();
  const scope = useScope();
  return (...key: unknown[]) => client.invalidateQueries({ queryKey: [...scope, ...key] });
}
