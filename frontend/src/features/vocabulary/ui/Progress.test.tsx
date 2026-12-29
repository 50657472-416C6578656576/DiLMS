import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { Progress } from './Progress';
import type { Entry } from './Words';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('marks only matching scheduled words for today without fetching another deck', async () => {
  const user: Profile = {
    id: 2,
    role: 'student',
    student_id: 3,
    name: 'Student',
    timezone: 'UTC',
    voice_minutes: 2,
    messenger_url: '',
    version: 1,
  };
  const due_on = '2037-01-02';
  const entry: Entry = {
    id: 4,
    term: 'car',
    translation: 'машина',
    student_id: 3,
    lesson_id: null,
    topic: '',
    review: {
      choices: 1,
      recognized: 0,
      written: 0,
      produced: 0,
      assisted: 1,
      due_on,
      recent: ['assisted'],
    },
    version: 1,
    meaning_version: 2,
    examples_version: 0,
    definition: '',
    aliases: [],
    examples: [],
    archived: false,
    own: true,
  };
  const get = vi.spyOn(api, 'GET');
  const client = new QueryClient();
  const key = [1, user.id, user.role, 'reviews', entry.student_id, false];
  const refetch = vi.fn(async () => []);
  function ActiveQueue() {
    useQuery({ queryKey: key, queryFn: refetch, staleTime: Infinity });
    return null;
  }
  const card = { entry_id: entry.id, due_on, meaning_version: entry.meaning_version };
  client.setQueryData(key, [
    card,
    { ...card, entry_id: 5, meaning_version: 1 },
    { ...card, entry_id: 6, due_on: '2037-01-03' },
  ]);
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <ActiveQueue />
        <Progress
          items={[entry, { ...entry, term: 'train', id: 5 }, { ...entry, term: 'bus', id: 6 }]}
        />
      </Account.Provider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Статистика' }));
  expect(screen.getByText('сегодня').getAttribute('datetime')).toBe(due_on);
  expect(screen.getAllByText(/2 января 2037/)).toHaveLength(2);
  expect(refetch).not.toHaveBeenCalled();
  await act(async () => client.invalidateQueries({ queryKey: key }));
  expect(refetch).toHaveBeenCalledOnce();
  expect(screen.queryByText('сегодня')).toBeNull();
  expect(screen.getAllByText(/2 января 2037/)).toHaveLength(3);
  expect(get).not.toHaveBeenCalled();
});
