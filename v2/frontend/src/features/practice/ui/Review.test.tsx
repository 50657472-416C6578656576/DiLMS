import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Account, type Profile } from '../../../shared/api/queries';
import type { Assignment, Attempt } from '../api';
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
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Practice work={work} voice={() => null} priority={null} />
      </Account.Provider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText('История работы'));
  const history = screen.getByRole('heading', { name: /Редакция 19/ }).parentElement;
  if (!history) throw Error('Missing history');
  const rows = history.querySelectorAll<HTMLElement>('.attempt');
  const first = rows.item(0);
  const last = rows.item(1);
  return { first, last };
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
