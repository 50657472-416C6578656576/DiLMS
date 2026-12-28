import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../shared/api/client';
import { Account, type Profile } from '../shared/api/queries';
import Study from './Study';
import { PupilNavigation, PupilPanel } from './shell/PupilNavigation';
import { parseRoute } from './route';

afterEach(cleanup);

const user: Profile = {
  id: 1,
  name: 'Преподаватель',
  role: 'teacher',
  student_id: null,
  timezone: 'UTC',
  version: 1,
};
function mount(id: number) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  client.setQueryData(
    [1, user.id, user.role, 'students', false],
    [
      { id: 3, name: 'Кирилл', archived: false },
      { id: 7, name: 'Катя', archived: false },
    ],
  );
  client.setQueryData([1, user.id, user.role, 'home'], {
    lessons: [
      {
        id: 21,
        student_id: 3,
        title: 'Урок',
        start: new Date().toISOString(),
        status: 'planned',
        duration: 60,
      },
    ],
  });
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <PupilNavigation route={parseRoute(id ? '#billing/' + id : '#billing')}>
          <PupilPanel />
          <Study section="billing" id={id} month="" />
        </PupilNavigation>
      </Account.Provider>
    </QueryClientProvider>,
  );
  return client;
}

it('does not request the ledger or select another pupil for an unavailable billing link', () => {
  const get = vi.spyOn(api, 'GET');
  mount(11);
  expect(get).not.toHaveBeenCalled();
  expect(screen.getByRole<HTMLSelectElement>('combobox').value).toBe('');
  expect(screen.getByText(/Оплата недоступна/)).toBeTruthy();
});

it('names the student selected by the billing link inside the payment dialog', async () => {
  const get = vi.spyOn(api, 'GET').mockImplementation(async (path) => ({
    data:
      path === '/api/v2/billing'
        ? { income: {} }
        : {
            account: { student_id: 7, price: '25.00', currency: 'EUR', version: 4 },
            items: [],
            balance: 0,
            next_cursor: null,
          },
    response: new Response(),
  }));
  mount(7);
  await userEvent.click(await screen.findByRole('button', { name: 'Внести оплату' }));
  expect(get).toHaveBeenCalledWith(
    '/api/v2/students/{student_id}/ledger',
    expect.objectContaining({
      params: expect.objectContaining({ path: { student_id: 7 } }),
    }),
  );
  const dialog = within(screen.getByRole('dialog', { name: 'Внести оплату' }));
  expect(dialog.getByText('Катя')).toBeTruthy();
  expect(dialog.queryByText('Кирилл')).toBeNull();
});

it('keeps the selected pupil and draft when the default billing list is reordered', async () => {
  vi.spyOn(api, 'GET').mockImplementation(async (path) => ({
    data:
      path === '/api/v2/billing'
        ? { income: {} }
        : {
            account: { student_id: 3, price: '7.00', currency: 'EUR', version: 1 },
            items: [],
            balance: 0,
            next_cursor: null,
          },
    response: new Response(),
  }));
  const client = mount(0);
  await userEvent.click(await screen.findByRole('button', { name: 'Внести оплату' }));
  await userEvent.type(screen.getByLabelText('Количество занятий'), '3');
  await act(() => {
    client.setQueryData([1, user.id, user.role, 'home'], {
      lessons: [
        {
          id: 24,
          student_id: 7,
          title: 'Другой урок',
          start: new Date().toISOString(),
          status: 'planned',
          duration: 60,
        },
      ],
    });
    client.setQueryData(
      [1, user.id, user.role, 'students', false],
      [
        { id: 7, name: 'Катя', archived: false },
        { id: 3, name: 'Кирилл П.', archived: false },
      ],
    );
  });
  const dialog = within(screen.getByRole('dialog', { name: 'Внести оплату' }));
  expect(await dialog.findByText('Кирилл П.')).toBeTruthy();
  expect(dialog.getByDisplayValue('21.00')).toBeTruthy();
  expect(screen.getByRole<HTMLSelectElement>('combobox').selectedOptions[0]?.textContent).toContain(
    'Кирилл П.',
  );
  expect(screen.getByRole('link', { name: 'Словарь' }).getAttribute('href')).toBe('#words/3');
});

const pupil: Profile = {
  id: 2,
  role: 'student',
  student_id: 3,
  name: 'Кирилл',
  timezone: 'UTC',
  version: 1,
  messenger_url: '',
  voice_minutes: 2,
};

function dictionary(account: Profile, id: number, entry: number) {
  const get = vi.spyOn(api, 'GET');
  get.mockClear();
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  const scope = [1, account.id, account.role];
  client.setQueryData(
    [...scope, 'students', false],
    account.role === 'teacher' ? [{ id: 3, name: 'Кирилл', archived: false }] : [],
  );
  const items = [1, 2].map((id) => ({
    id,
    term: 'bank',
    translation: id === 1 ? 'банк' : 'берег',
    aliases: [],
    examples: [],
    topic: '',
    definition: '',
    version: 1,
    own: true,
    student_id: 3,
    lesson_id: null,
    archived: false,
  }));
  client.setQueryData([...scope, 'words', 3, false], { items, questions: [] });
  client.setQueryData([...scope, 'reviews', 3, false], []);
  const view = (wordId: number) => (
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user: account, generation: 1 }}>
        <Study section="words" id={id} wordId={wordId} month="" />
      </Account.Provider>
    </QueryClientProvider>
  );
  const { rerender } = render(view(entry));
  return { get, open: (target: number) => rerender(view(target)) };
}

it.each([0, 3])(
  'focuses an exact word ID from pupil link %s and keeps drafts when changing bookmarks',
  (id) => {
    const { get, open } = dictionary(pupil, id, 2);
    const first = screen.getByText('банк').closest('article')!;
    const second = screen.getByText('берег').closest('article')!;
    expect(document.activeElement).toBe(second);
    fireEvent.click(within(second).getByText('Добавить пример'));
    const input = within(second).getByLabelText('Примеры по одному на строку');
    fireEvent.change(input, { target: { value: 'By the river bank.' } });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'берег' } });
    expect(screen.queryByText('банк')).toBeNull();
    open(1);
    expect(document.activeElement).toBe(screen.getByText('банк').closest('article'));
    expect(document.activeElement?.getAttribute('data-entry-id')).toBe(first.dataset.entryId);
    expect(screen.getByDisplayValue('By the river bank.')).toBe(input);
    open(42);
    expect(screen.getByText(/Слово из закладки недоступно/)).toBeTruthy();
    expect(screen.getByDisplayValue('By the river bank.')).toBe(input);
    expect(get).not.toHaveBeenCalled();
  },
);

it.each([
  [pupil, 7],
  [user, 0],
  [user, 17],
] as const)('does not request unscoped or unavailable dictionaries for $role', (account, id) => {
  const { get } = dictionary(account, id, 2);
  expect(screen.getByText(/Слово из закладки недоступно/)).toBeTruthy();
  expect(screen.queryByText('берег')).toBeNull();
  expect(get).not.toHaveBeenCalled();
});
