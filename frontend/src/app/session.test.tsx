import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { inspect } from '../features/identity';
import { RequestError } from '../shared/api/client';
import { useSession } from './session';

vi.mock('../features/identity', () => ({ inspect: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.mocked(inspect).mockReset();
});

const initial: Awaited<ReturnType<typeof inspect>> = {
  session: {
    authenticated: true,
    setup_required: false,
    support_setup_required: false,
    name: 'Студия',
    mascot: false,
    slogan: '',
    language: 'ru' as const,
    default_language: 'ru' as const,
    csrf_token: '',
  },
  user: {
    id: 3,
    name: 'Ученик',
    role: 'student',
    student_id: 5,
    version: 1,
    timezone: 'UTC',
    messenger_url: '',
    voice_minutes: 2,
  },
};

it('keeps verification blocking and retryable when a background check overtakes it and fails', async () => {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  let finish!: (data: typeof initial) => void;
  const pending = new Promise<typeof initial>((resolve) => {
    finish = resolve;
  });
  const unavailable = new RequestError(503, 'unavailable', 'Сервис временно недоступен.');
  vi.mocked(inspect)
    .mockResolvedValueOnce(initial)
    .mockReturnValueOnce(pending)
    .mockRejectedValueOnce(unavailable)
    .mockResolvedValueOnce(initial);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useSession(), { wrapper });
  await waitFor(() => expect(result.current.state?.user?.id).toBe(3));
  const trusted = result.current.state;
  let check!: Promise<void>;
  act(() => {
    check = result.current.verify(true);
  });
  expect(result.current.hidden).toBe(true);
  await act(() => result.current.verify());
  expect(result.current.hidden).toBe(true);
  expect(result.current.error).toBe(unavailable);
  await act(async () => {
    finish(initial);
    await check;
  });
  expect(result.current.hidden).toBe(true);
  expect(result.current.error).toBe(unavailable);
  expect(result.current.state).toBe(trusted);
  await act(() => result.current.verify(true));
  expect(result.current.hidden).toBe(false);
  expect(result.current.error).toBeUndefined();
  expect(result.current.state?.generation).toBe(trusted?.generation);
  expect(invalidate).toHaveBeenCalledOnce();
});
