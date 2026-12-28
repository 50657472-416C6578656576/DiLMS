import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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

function startLookup(word = 'bridge') {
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
  fireEvent.click(screen.getByText('Добавить слово'));
  const term = screen.getByLabelText<HTMLInputElement>('Слово или фраза');
  const translation = screen.getByLabelText<HTMLInputElement>('Перевод');
  fireEvent.change(term, { target: { value: word } });
  return { post, term, translation, client };
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
async function pick() {
  fireEvent.click(await screen.findByRole('button', { name: 'Подставить перевод' }));
}

it('suggests a local translation in the tracked draft and waits for explicit addition', async () => {
  const { post, term, translation } = startLookup();
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  await pick();
  expect(post).toHaveBeenCalledExactlyOnceWith('/api/v2/lexicon/lookups', {
    body: { term: 'bridge', external: false },
  });
  expect(term.value).toBe('bridge');
  expect(translation.value).toBe('мост');
  expect(document.activeElement).toBe(translation);
  expect(canLeave()).toBe(false);
  click('Добавить');
  await screen.findByText('Сохранено');
  expect(post.mock.calls[1]?.[1]).toMatchObject({
    body: { term: 'bridge', translation: 'мост', definition: '', examples: [] },
  });
  expect(screen.getByLabelText<HTMLInputElement>('Перевод').value).toBe('');
  expect(screen.queryByText('Подставить перевод')).toBeNull();
  expect(canLeave()).toBe(true);
});

it('preserves the writer’s spelling, examples and existing translation', async () => {
  const { term, translation } = startLookup('Bridge');
  fireEvent.click(screen.getByText('Примеры', { exact: true }));
  const examples = screen.getByLabelText<HTMLTextAreaElement>('Примеры по одному на строку');
  fireEvent.change(examples, { target: { value: 'My bridge.' } });
  fireEvent.change(translation, { target: { value: 'переход' } });
  await pick();
  expect(screen.getByRole('alert').textContent).toMatch(/очистите поле/i);
  expect(translation.value).toBe('переход');
  fireEvent.change(translation, { target: { value: '' } });
  await pick();
  expect(translation.value).toBe('мост');
  expect(term.value).toBe('Bridge');
  expect(examples.value).toBe('My bridge.');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('offers a one-shot external lookup for the displayed word only, even after refetch or edits', async () => {
  const { post, term, client } = startLookup();
  click('Словарная справка');
  await screen.findByText(suggestion.definition);
  expect(post).toHaveBeenCalledOnce();
  post.mockResolvedValueOnce({
    data: {
      items: [
        {
          ...suggestion,
          translation: '',
          definition: 'An external definition',
          source: 'Free Dictionary API',
        },
      ],
    },
    response: new Response(),
  });
  click('Искать во внешнем словаре');
  await screen.findByText('An external definition');
  expect(post).toHaveBeenNthCalledWith(2, '/api/v2/lexicon/lookups', {
    body: { term: 'bridge', external: true },
  });
  await act(async () => {
    await client.refetchQueries({ type: 'active', queryKey: [1, 2, 'student', 'dictionary'] });
  });
  fireEvent.change(term, { target: { value: 'house' } });
  expect(screen.queryByText('An external definition')).toBeNull();
  expect(screen.queryByText('Искать во внешнем словаре')).toBeNull();
  expect(post).toHaveBeenCalledTimes(3);
  expect(post).toHaveBeenLastCalledWith('/api/v2/lexicon/lookups', {
    body: { term: 'bridge', external: false },
  });
});

it('ignores a delayed response for a previous word', async () => {
  const { post, term } = startLookup();
  let resolve!: () => void;
  const slow = new Promise<void>((done) => {
    resolve = done;
  });
  post.mockImplementationOnce(async () => {
    await slow;
    return { data: { items: [suggestion] }, response: new Response() };
  });
  click('Словарная справка');
  expect(post).toHaveBeenCalledOnce();
  fireEvent.change(term, { target: { value: '' } });
  await act(async () => resolve());
  expect(screen.queryByText('Подставить перевод')).toBeNull();
});

it('can retry an unavailable external dictionary without losing the local guide', async () => {
  const { post } = startLookup();
  click('Словарная справка');
  await screen.findByText(suggestion.definition);
  post.mockRejectedValueOnce(new Error('offline'));
  click('Искать во внешнем словаре');
  await screen.findByText(/Внешний словарь временно недоступен/);
  expect(screen.getByText(suggestion.definition)).toBeTruthy();
  post.mockResolvedValueOnce({ data: { items: [] }, response: new Response() });
  click('Искать во внешнем словаре');
  await screen.findByText(/Во внешнем словаре ничего не найдено/);
  expect(screen.queryByText(/временно недоступен/)).toBeNull();
});
