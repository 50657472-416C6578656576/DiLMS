import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Bookmark } from '../../features/progress';
import { Words } from '../../features/vocabulary';
import { Account, type Profile } from '../../shared/api/queries';

afterEach(cleanup);

const user: Profile = {
  id: 2,
  role: 'student',
  student_id: 3,
  name: 'Student',
  timezone: 'UTC',
  version: 1,
  messenger_url: '',
};
const word = {
  id: 1,
  term: 'shelter',
  translation: 'укрытие',
  topic: 'Weather',
  own: true,
  aliases: [],
  examples: [],
};
function dictionary(items?: (typeof word)[]) {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  const scope = [1, user.id, user.role];
  if (items) client.setQueryData([...scope, 'words', 3, false], { items, questions: [] });
  client.setQueryData(
    [...scope, 'reviews', 3, false],
    items?.length === 0 ? [] : [{ ...word, entry_id: 1 }],
  );
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Words
          student_id={3}
          bookmark={(entry_id) => <Bookmark student_id={3} source={{ entry_id }} />}
        />
      </Account.Provider>
    </QueryClientProvider>,
  );
}

it('allows practice before the paginated vocabulary has loaded', () => {
  dictionary();
  expect(screen.getByLabelText('Ваш ответ')).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'К списку слов' }).disabled).toBe(true);
});

it('moves focus to search and keeps the practice answer while filtering the dictionary', () => {
  dictionary([word]);
  const answer = screen.getByLabelText<HTMLInputElement>('Ваш ответ');
  fireEvent.change(answer, { target: { value: 'shel' } });
  fireEvent.click(screen.getByRole('button', { name: 'К списку слов' }));
  const search = screen.getByRole('searchbox');
  expect(document.activeElement).toBe(search);
  fireEvent.change(search, { target: { value: 'not present' } });
  expect(screen.getByText('Нет слов в этой подборке.')).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>('Ваш ответ').value).toBe('shel');
});

it('opens and focuses the new entry form when there are no active words', () => {
  dictionary([]);
  expect(screen.queryByText('Все слова на сегодня повторены.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Добавить первое слово' }));
  const field = screen.getByLabelText('Слово или фраза');
  expect(field.closest('details')?.open).toBe(true);
  expect(document.activeElement).toBe(field);
});

it('allows saving an active word for later without opening the editing form', () => {
  dictionary([word]);
  const action = screen.getByRole('button', { name: 'В закладки' });
  expect(action.closest('details')).toBeNull();
});
