import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Account, type Profile } from '../../../shared/api/queries';
import { api } from '../../../shared/api/client';
import { QuickWords } from './Training';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const user: Profile = {
  id: 3,
  student_id: 9,
  role: 'student',
  version: 1,
  timezone: 'UTC',
  name: 'Pupil',
  messenger_url: '',
};
function renderQuick(terms: string[]) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData([1, 3, 'student', 'reviews', 9, true], []);
  client.setQueryData([1, 3, 'student', 'free-cards', 9], {
    items: terms.map((term, index) => ({ id: index + 1, translation: 'Пример ' + index, term })),
  });
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <QuickWords student_id={9} />
      </Account.Provider>
    </QueryClientProvider>,
  );
}

it('offers a local deck without recording a second scheduled review', () => {
  const send = vi.spyOn(api, 'POST');
  renderQuick(['rain', 'storm']);
  expect(screen.queryByText('rain')).toBeNull();
  fireEvent.click(screen.getByText('Показать ответ'));
  expect(screen.getByText('rain')).toBeTruthy();
  fireEvent.click(screen.getByText('Дальше'));
  expect(screen.queryByText('storm')).toBeNull();
  fireEvent.click(screen.getByText('Показать ответ'));
  fireEvent.click(screen.getByText('Завершить'));
  expect(screen.getByText('Повторение завершено.')).toBeTruthy();
  expect(send).not.toHaveBeenCalled();
});

it('shows how to start when the dictionary is empty', () => {
  renderQuick([]);
  expect(screen.getByText(/Добавьте слово в словарь/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Перейти в словарь' }).getAttribute('href')).toBe('#words');
});
