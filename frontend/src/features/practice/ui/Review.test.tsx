import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Account, type Profile } from '../../../shared/api/queries';
import type { Assignment, Attempt } from '../api';
import { api } from '../../../shared/api/client';
import { Practice } from './Review';

afterEach(cleanup);

const teacher: Profile = {
  id: 1,
  student_id: null,
  role: 'teacher',
  name: 'Teacher',
  version: 1,
  timezone: 'UTC',
  studio: {
    name: 'Sample',
    slogan: '',
    teacher: 'Teacher',
    timezone: 'UTC',
    duration: 60,
    version: 1,
    voice_minutes: 2,
    messenger_url: '',
    mascot: false,
  },
};
const pupil: Profile = {
  id: 2,
  student_id: 5,
  role: 'student',
  name: 'Pupil',
  version: 1,
  timezone: 'UTC',
  messenger_url: '',
};
const step: Attempt = {
  id: 9,
  number: 1,
  step: 2,
  correct: true,
  assisted: false,
  submitted_at: '2027-01-03T19:00:00Z',
  grade: null,
  answer: { type: 'choice', value: 1 },
  assets: [],
  feedback: [],
  question: {
    kind: 'choice',
    prompt: 'Pick the verb',
    options: [
      { id: 1, text: 'walk' },
      { id: 2, text: 'quiet' },
    ],
  },
};
function history(
  user: Profile,
  kind: 'choice' | 'gap',
  attempt = step,
  returned?: { draft_cleared: boolean },
) {
  const question = {
    kind,
    prompt: 'Main exercise',
    options:
      kind === 'gap'
        ? []
        : [
            { id: 1, text: 'bus' },
            { id: 2, text: 'car' },
          ],
  };
  const main: Attempt = {
    ...step,
    step: 0,
    id: 8,
    answer: kind === 'gap' ? { type: 'text', value: 'something' } : { type: 'choice', value: 1 },
    question,
  };
  const work: Assignment = {
    ...question,
    id: 7,
    lesson_id: 11,
    material_id: 15,
    block_id: 17,
    block_revision_id: 19,
    version: 22,
    mode: 'homework',
    status: returned ? 'returned' : 'correct',
    due: null,
    priority: false,
    hint: null,
    draft: null,
    draft_cleared: returned?.draft_cleared ?? false,
    attempts: [main],
    assets: [],
    adaptation: null,
    retired: false,
    skill: 'Reading',
  };
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData([1, user.id, user.role, 'history', work.id], [work]);
  client.setQueryData([1, user.id, user.role, 'attempts', work.id], [attempt, main]);
  const view = (item: Assignment) => (
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Practice work={item} voice={() => null} priority={null} />
      </Account.Provider>
    </QueryClientProvider>
  );
  const { rerender } = render(view(work));
  fireEvent.click(screen.getByText('История работы'));
  const history = screen.getByRole('heading', { name: /Редакция 19/ }).parentElement;
  if (!history) throw Error('Missing history');
  const rows = history.querySelectorAll<HTMLElement>('.attempt');
  const first = rows.item(0);
  const last = rows.item(1);
  return { first, last, work, main, client, update: (next: Assignment) => rerender(view(next)) };
}
it.each(['gap', 'choice'] as const)(
  'shows a completed step with its own options after a main %s question',
  (kind) => {
    const { first, last } = history(teacher, kind);
    expect(first.querySelector('.answer')?.textContent).toBe('walk');
    expect(within(first).getByText(/Шаг 2/)).toBeTruthy();
    expect(within(first).getByText('Pick the verb')).toBeTruthy();
    expect(within(first).getByText('quiet')).toBeTruthy();
    expect(first.textContent).not.toContain('bus');
    expect(within(first).getByText('Оставить комментарий')).toBeTruthy();
    expect(within(first).queryByText('Поставить оценку')).toBeNull();
    expect(within(first).queryByText('Подтвердить решение')).toBeNull();
    expect(last.querySelector('.answer')?.textContent).toBe(kind === 'gap' ? 'something' : 'bus');
    expect(within(last).getByText('Поставить оценку')).toBeTruthy();
  },
);
it('never substitutes the main option if legacy step details are unavailable', () => {
  const { first } = history(pupil, 'choice', { ...step, question: null });
  expect(first.textContent).not.toContain('bus');
  expect(within(first).getByText('Текст шага недоступен.')).toBeTruthy();
  expect(within(first).queryByText('Проверить ответ')).toBeNull();
});
it.each([true, false])(
  'restores a returned answer separately from its saved attempt when draft_cleared is %s',
  (draft_cleared) => {
    const { last } = history(pupil, 'gap', step, { draft_cleared });
    expect(screen.getByLabelText<HTMLTextAreaElement>('Ваш ответ').value).toBe(
      draft_cleared ? '' : 'something',
    );
    expect(last.querySelector('.answer')?.textContent).toBe('something');
  },
);

it('keeps unsent feedback attached to the original attempt across a draft and resubmission', async () => {
  const { work, main, update } = history(teacher, 'gap');
  fireEvent.click(screen.getByText('Скрыть историю'));
  const first = { ...work, status: 'incorrect' as const, version: 24 };
  update(first);
  fireEvent.click(screen.getByText('Проверить ответ'));
  fireEvent.change(screen.getByLabelText('Комментарий к попытке'), {
    target: { value: 'Original comment' },
  });
  fireEvent.change(screen.getByLabelText('Пояснение'), { target: { value: 'Original decision' } });
  update({ ...first, status: 'draft', version: 25 });
  expect(screen.getByDisplayValue('Original decision')).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Подтвердить решение' }).disabled).toBe(
    true,
  );
  update({ ...first, status: 'submitted', version: 26, attempts: [{ ...main, id: 18, number: 2 }] });
  expect(screen.getByText(/черновик к попытке 1/)).toBeTruthy();
  const earlier = screen.getByDisplayValue('Original comment').closest('.attempt')!;
  expect(earlier.textContent).toContain('Попытка 1');
  expect(screen.getByDisplayValue('Original decision').closest('.attempt')).toBe(earlier);
  expect(
    screen
      .getByText(/Попытка 2/)
      .closest('.attempt')
      ?.querySelector('textarea')?.value,
  ).toBe('');
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  vi.spyOn(api, 'GET').mockResolvedValue({
    data: {
      items: [
        { ...main, feedback: [{ id: 12, kind: 'comment', version: 3, body: 'Original comment' }] },
      ],
      next_cursor: null,
    },
    response: new Response(),
  });
  const old = within(earlier as HTMLElement);
  fireEvent.click(old.getByRole('button', { name: 'Оставить комментарий' }));
  await old.findByText('Original comment', { selector: 'p' });
  fireEvent.change(old.getByLabelText('Комментарий к попытке'), {
    target: { value: 'Revised comment' },
  });
  fireEvent.click(old.getByRole('button', { name: 'Оставить комментарий' }));
  expect(post.mock.calls.at(-1)?.[1]).toMatchObject({
    params: { path: { attempt_id: main.id } },
    body: { expected_feedback_version: 3, body: 'Revised comment' },
  });
  expect(screen.getByDisplayValue('Original decision')).toBeTruthy();
});

it.each([false, true])(
  'keeps unsent step text while the main answer is returned (composing %s)',
  async (composing) => {
    const { work, update } = history(pupil, 'gap');
    fireEvent.click(screen.getByText('Скрыть историю'));
    const returned: Assignment = {
      ...work,
      status: 'returned',
      version: 26,
      adaptation: {
        completed: 0,
        released: 1,
        version: 3,
        explanation: null,
        current: {
          kind: 'gap',
          step: 1,
          prompt: 'Second question',
          options: [],
          draft: null,
          draft_cleared: false,
        },
      },
    };
    update(returned);
    expect(screen.queryByText('Second question')).toBeNull();
    expect(screen.getAllByLabelText('Ваш ответ')).toHaveLength(1);

    const accepted: Assignment = { ...returned, status: 'correct', version: 27 };
    update(accepted);
    const local = 'Unsent step text';
    const save = vi
      .spyOn(api, 'PUT')
      .mockResolvedValue({ data: { version: 4 }, response: new Response() });
    if (composing) fireEvent.compositionStart(screen.getByLabelText('Ваш ответ'));
    fireEvent.change(screen.getByLabelText('Ваш ответ'), { target: { value: local } });
    update({ ...returned, version: 28 });
    expect(screen.queryByText('Second question')).toBeNull();
    expect(screen.getByText(local)).toBeTruthy();
    expect(screen.getAllByLabelText('Ваш ответ')).toHaveLength(1);
    update({ ...accepted, version: 29 });
    expect(screen.getByDisplayValue(local)).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить мой вариант' }));
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]?.[1]).toMatchObject({
      params: { path: { assignment_id: work.id, step: 1 } },
      body: { answer: { type: 'text', value: local } },
    });
  },
);
