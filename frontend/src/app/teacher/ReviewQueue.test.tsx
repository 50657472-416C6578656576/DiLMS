import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../shared/api/client';
import { Account, type Profile } from '../../shared/api/queries';
import type { ReviewItem } from './queue';
import Works from './Works';

afterEach(cleanup);

const user: Profile = {
  id: 2,
  name: 'Преподаватель',
  role: 'teacher',
  student_id: null,
  timezone: 'UTC',
  version: 1,
};
const work: ReviewItem = {
  id: 11,
  student_id: 7,
  student_name: 'Лена',
  lesson_id: 21,
  lesson_title: 'На вокзале',
  block_id: 31,
  mode: 'homework',
  prompt: 'Купить билет',
  status: 'returned',
  due: null,
  priority: true,
  skill: 'Speaking',
  assisted: true,
  warmup: false,
  reinforcing: false,
};

it.each([
  ['homework', 'На дом', 0],
  ['homework', 'На дом', work.student_id],
  ['all', 'Все', 0],
  ['all', 'Все', work.student_id],
] as const)(
  'paginates %s (%s) for pupil filter %i with lesson and assistance intact',
  async (view, tab, studentId) => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
    client.setQueryData(
      [1, user.id, user.role, 'students', false],
      [{ id: work.student_id, name: work.student_name }],
    );
    const get = vi
      .spyOn(api, 'GET')
      .mockResolvedValueOnce({
        data: { items: [work], next_cursor: 'more', total: 26 },
        response: new Response(),
      })
      .mockResolvedValueOnce({
        data: {
          items: [
            {
              ...work,
              id: 12,
              block_id: 32,
              prompt: 'Найти поезд',
              priority: false,
              mode: view === 'all' ? 'classwork' : 'homework',
            },
          ],
          next_cursor: null,
          total: 26,
        },
        response: new Response(),
      });
    const remember = vi.fn();
    render(
      <QueryClientProvider client={client}>
        <Account.Provider value={{ user, generation: 1 }}>
          <Works studentId={studentId} filter={view} remember={remember} />
        </Account.Provider>
      </QueryClientProvider>,
    );
    const query = { limit: 25, view, ...(studentId ? { student_id: studentId } : {}) };
    const row = await screen.findByRole('link', {
      name: /Лена.*На вокзале.*Главное.*Speaking.*С помощью.*Купить билет/,
    });
    expect(row.getAttribute('href')).toBe('#work/21/31');
    expect(screen.getByRole('button', { name: tab + ' · 26' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(get).toHaveBeenCalledExactlyOnceWith(
      '/api/v2/review-queue',
      expect.objectContaining({ params: { query } }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Следующие работы' }));
    const next = await screen.findByRole('link', { name: /Найти поезд/ });
    expect(next.getAttribute('href')).toBe(view === 'all' ? '#lesson/21/32' : '#work/21/32');
    expect(next.textContent).toContain(view === 'all' ? 'На уроке' : 'На дом');
    expect(screen.queryByText(work.prompt)).toBeNull();
    expect(remember).toHaveBeenCalledWith(['more']);
    expect(get).toHaveBeenLastCalledWith(
      '/api/v2/review-queue',
      expect.objectContaining({ params: { query: { ...query, cursor: 'more' } } }),
    );
  },
);
