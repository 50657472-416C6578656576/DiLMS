import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../shared/api/client';
import { Account, type Profile } from '../../shared/api/queries';
import StudentBookmarks from './Bookmarks';

afterEach(cleanup);

it('returns to My work and explains the actual word, exercise and excerpt actions', async () => {
  const user: Profile = {
    id: 2,
    role: 'student',
    student_id: 3,
    name: 'Student',
    timezone: 'UTC',
    version: 1,
  };
  vi.spyOn(api, 'GET').mockResolvedValue({
    data: { items: [], teacher_id: 1, next_cursor: null },
    response: new Response(),
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Account.Provider value={{ user, generation: 1 }}>
        <StudentBookmarks studentId={3} />
      </Account.Provider>
    </QueryClientProvider>,
  );
  await screen.findByText('Нет закладок');
  expect(
    screen.getByText(/В словаре нажмите «В закладки».*«На потом».*«Выбрать фрагмент»/),
  ).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Мои работы' }).getAttribute('href')).toBe('#works');
  expect(screen.getByRole('link', { name: 'Словарь' }).getAttribute('href')).toBe('#words');
  expect(screen.getByRole('link', { name: 'Уроки' }).getAttribute('href')).toBe('#calendar');
});

it('offers only the return link when the requested profile is unavailable', () => {
  const get = vi.spyOn(api, 'GET');
  render(<StudentBookmarks studentId={0} />);
  expect(screen.getByText('Профиль ученика недоступен.')).toBeTruthy();
  expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['#works']);
  expect(get).not.toHaveBeenCalled();
});
