import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { api } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { Examples, readExamples } from './Examples';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('copies a library choice into a single step and leaves other answers in place', async () => {
  const user: Profile = {
    id: 1,
    student_id: null,
    role: 'teacher',
    name: 'Teacher',
    version: 1,
    timezone: 'UTC',
    studio: {
      name: 'Sample',
      default_language: 'ru' as const,
      slogan: '',
      teacher: 'Teacher',
      timezone: 'UTC',
      duration: 60,
      version: 1,
      voice_minutes: 2,
      messenger_url: '',
      mascot: true,
    },
  };
  const post = vi.spyOn(api, 'POST');
  const get = vi.spyOn(api, 'GET').mockResolvedValue({
    response: new Response(),
    data: {
      items: [
        {
          id: 7,
          title: 'Unit 5',
          blocks: [
            { kind: 'file', prompt: 'Other file' },
            {
              kind: 'choice',
              prompt: 'Choose the word',
              hint: 'Think',
              options: [
                { id: 7, text: 'banana' },
                { id: 11, text: 'apple' },
              ],
              answer_key: [11],
            },
          ],
        },
      ],
      next_cursor: null,
    },
  });
  const changed = vi.fn();
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <Account.Provider value={{ user, generation: 1 }}>
        <form>
          <Examples enabled changed={changed} />
        </form>
      </Account.Provider>
    </QueryClientProvider>,
  );
  expect(get).not.toHaveBeenCalled();
  const first = within(screen.getByRole('group', { name: 'Пример 1' }));
  const second = within(screen.getByRole('group', { name: 'Пример 2' }));
  fireEvent.change(first.getByLabelText('Задание'), { target: { value: 'The word is ___' } });
  fireEvent.change(first.getByLabelText(/^Правильные ответы/), { target: { value: 'fruit\nFruit' } });
  fireEvent.click(second.getByRole('button', { name: 'Из библиотеки' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Выберите пример' }));
  await dialog.findByText('Ключ · apple');
  expect(dialog.queryByText('Other file')).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: 'Взять пример' }));
  expect(changed).toHaveBeenCalledOnce();
  expect(post).not.toHaveBeenCalled();
  const read = () => readExamples(new FormData(container.querySelector('form')!));
  expect(read()).toMatchObject({
    steps: [
      { kind: 'gap', prompt: 'The word is ___', answer_key: ['fruit', 'Fruit'] },
      {
        kind: 'choice',
        prompt: 'Choose the word',
        answer_key: [2],
        hint: 'Think',
        options: [
          { id: 1, text: 'banana' },
          { id: 2, text: 'apple' },
        ],
      },
    ],
    warmup: null,
  });
  fireEvent.change(second.getByLabelText('Варианты по одному на строку'), {
    target: { value: 'orange\nbanana' },
  });
  expect(second.getByLabelText<HTMLSelectElement>('Правильный ответ').value).toBe('');
});
