import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { canLeave } from '../../../shared/lib/navigation';
import { Words } from './Words';

afterEach(cleanup);

const user: Profile = {
  id: 2,
  role: 'student',
  student_id: 3,
  name: 'Student',
  timezone: 'UTC',
  version: 1,
  messenger_url: '',
  voice_minutes: 2,
};
const suggestion = {
  term: 'bridge',
  translation: 'мост',
  definition: 'A way across a river',
  example: 'Cross the bridge.',
  phonetic: '',
  source: 'DiLMS',
};

function startLookup() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData([1, 2, 'student', 'words', 3, false], { items: [], questions: [] });
  vi.spyOn(client, 'invalidateQueries').mockResolvedValue();
  const post = vi.spyOn(api, 'POST').mockResolvedValue({
    data: { items: [suggestion] },
    response: new Response(),
  });
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Words student_id={3} />
      </Account.Provider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText('Подобрать перевод'));
  const term = screen.getByLabelText('Английское слово');
  fireEvent.change(term, { target: { value: 'bridge' } });
  return { post, term };
}

async function pick() {
  fireEvent.click(screen.getByRole('button', { name: 'Найти' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Подставить перевод' }));
}

it('opens a tracked draft from a local suggestion and waits for explicit save', async () => {
  const { post } = startLookup();
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  await pick();
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/api/v2/lexicon/lookups', {
    body: { term: 'bridge', external: false },
  });
  const term = screen.getByLabelText<HTMLInputElement>('Слово или фраза');
  const translation = screen.getByLabelText<HTMLInputElement>('Перевод');
  expect(term.closest('details')?.open).toBe(true);
  expect(term.value).toBe('bridge');
  expect(translation.value).toBe('мост');
  expect(document.activeElement).toBe(translation);
  expect(canLeave()).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Добавить' }));
  await screen.findByText('Сохранено');
  expect(post.mock.calls[1]?.[1]).toMatchObject({
    body: { term: 'bridge', translation: 'мост', definition: '', examples: [] },
  });
  expect(screen.getByLabelText<HTMLInputElement>('Перевод').value).toBe('');
  expect(canLeave()).toBe(true);
});

it('fills only the blank translation alongside the learner’s own examples and spelling', async () => {
  startLookup();
  fireEvent.click(screen.getByText('Добавить слово'));
  const term = screen.getByLabelText<HTMLInputElement>('Слово или фраза');
  const examples = screen.getByLabelText<HTMLTextAreaElement>('Примеры по одному на строку');
  fireEvent.change(term, { target: { value: 'Bridge' } });
  fireEvent.change(examples, { target: { value: 'My bridge.' } });
  await pick();
  expect(term.value).toBe('Bridge');
  expect(examples.value).toBe('My bridge.');
  expect(screen.getByLabelText<HTMLInputElement>('Перевод').value).toBe('мост');
});

it.each([
  ['river', ''],
  ['bridge', 'переход'],
])(
  'protects conflicting draft fields (%s, %s) without partially filling the form',
  async (word, meaning) => {
    const { post } = startLookup();
    fireEvent.click(screen.getByText('Добавить слово'));
    const term = screen.getByLabelText<HTMLInputElement>('Слово или фраза');
    const translation = screen.getByLabelText<HTMLInputElement>('Перевод');
    fireEvent.change(term, { target: { value: word } });
    fireEvent.change(translation, { target: { value: meaning } });
    await pick();
    expect(screen.getByRole('alert').textContent).toMatch(/очистите поле/i);
    expect(term.value).toBe(word);
    expect(translation.value).toBe(meaning);
    expect(document.activeElement).toBe(meaning ? translation : term);
    expect(post).toHaveBeenCalledTimes(1);
  },
);

it('clears results and external consent on editing the search term, including a return to the original word', async () => {
  const { post, term } = startLookup();
  post.mockResolvedValueOnce({
    data: { items: [{ ...suggestion, translation: '' }] },
    response: new Response(),
  });
  const external = screen.getByRole<HTMLInputElement>('checkbox', { name: /внешнем словаре/ });
  fireEvent.click(external);
  fireEvent.click(screen.getByRole('button', { name: 'Найти' }));
  await screen.findByText(suggestion.definition);
  expect(post).toHaveBeenCalledWith('/api/v2/lexicon/lookups', {
    body: { term: 'bridge', external: true },
  });
  expect(screen.queryByText('Подставить перевод')).toBeNull();
  fireEvent.change(term, { target: { value: 'river' } });
  expect(screen.queryByText(suggestion.definition)).toBeNull();
  expect(external.checked).toBe(false);
  fireEvent.change(term, { target: { value: 'bridge' } });
  expect(external.checked).toBe(false);
  expect(post).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Найти' }));
  await screen.findByText('Подставить перевод');
  expect(post.mock.calls[1]?.[1]).toMatchObject({ body: { external: false } });
  fireEvent.change(term, { target: { value: 'house' } });
  expect(screen.queryByText('Подставить перевод')).toBeNull();
});

it('does not send an autofilled replacement under prior consent', async () => {
  const { post } = startLookup();
  const external = screen.getByRole<HTMLInputElement>('checkbox', { name: /внешнем словаре/ });
  fireEvent.click(external);
  screen.getByLabelText<HTMLInputElement>('Английское слово').value = 'river';
  fireEvent.click(screen.getByRole('button', { name: 'Найти' }));
  await screen.findByRole('button', { name: 'Подставить перевод' });
  expect(post.mock.calls[0]?.[1]).toMatchObject({ body: { term: 'river', external: false } });
  expect(external.checked).toBe(false);
});

it('ignores a late response for a changed query', async () => {
  const { post, term } = startLookup();
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  post.mockImplementationOnce(async () => {
    await pending;
    return { data: { items: [suggestion] }, response: new Response() };
  });
  fireEvent.click(screen.getByRole('button', { name: 'Найти' }));
  fireEvent.change(term, { target: { value: 'door' } });
  release();
  await screen.findByRole('button', { name: 'Найти' });
  expect(screen.queryByText('Подставить перевод')).toBeNull();
});
