import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Account, type Profile } from '../../../shared/api/queries';
import type { Assignment, Attempt } from '../api';
import { api } from '../../../shared/api/client';
import { canLeave } from '../../../shared/lib/navigation';
import { AttemptGrade, Practice } from './Review';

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
    default_language: 'ru' as const,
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
  const view = (item: Assignment, priority: number | null = null) => (
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Practice work={item} voice={() => null} priority={priority} />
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
  return {
    first,
    last,
    work,
    main,
    client,
    update: (next: Assignment, priority?: number) => rerender(view(next, priority)),
  };
}

it('guards a cleared deadline when another task becomes the priority without changing this version', async () => {
  const { work, update } = history(teacher, 'gap');
  fireEvent.click(screen.getByText('Скрыть историю'));
  const dated = { ...work, due: '2037-02-20', version: 23 };
  update(dated, 12);
  fireEvent.click(screen.getByText('Срок и приоритет'));
  const patch = vi.spyOn(api, 'PATCH').mockResolvedValue({ data: {}, response: new Response() });
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: 'Убрать срок' }));
  expect(screen.getByLabelText<HTMLInputElement>('Срок').value).toBe('');
  expect(canLeave()).toBe(false);
  update(dated, 14);
  expect(screen.getByRole('alert').textContent).toContain('Данные изменились');
  expect(screen.getByText(/Главное задание изменилось/)).toBeTruthy();
  const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Сохранить' });
  expect(save.disabled).toBe(true);
  fireEvent.click(save);
  expect(patch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Загрузить с сервера' }));
  expect(screen.queryByText(/Главное задание изменилось/)).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>('Срок').value).toBe(dated.due);
  fireEvent.click(screen.getByRole('button', { name: 'Убрать срок' }));
  fireEvent.click(screen.getByLabelText('Сделать главным вместо предыдущего задания'));
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  await screen.findByText('Сохранено');
  expect(patch.mock.calls[0]?.[1]).toMatchObject({
    body: { expected_version: dated.version, previous_priority: 14, priority: true, due: null },
  });
});

it('shows teacher feedback above the retry editor without losing the previous submission or history', () => {
  const { work, main, update, last } = history(pupil, 'gap');
  update({
    ...work,
    status: 'returned',
    version: 23,
    attempts: [
      { ...main, feedback: [{ id: 8, version: 1, kind: 'returned', body: 'Check the tense' }] },
    ],
  });
  const feedback = screen.getByText(/Check the tense/);
  const editor = screen.getByLabelText('Ваш ответ');
  expect(feedback.compareDocumentPosition(editor) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByDisplayValue('something')).toBe(editor);
  expect(last.querySelector('.answer')?.textContent).toBe('something');
  expect(screen.getByText('Скрыть историю')).toBeTruthy();
});

it.each([teacher, pupil])('identifies submissions with only files for $role', (user) => {
  const { main, work, update } = history(user, 'gap');
  fireEvent.click(screen.getByText('Скрыть историю'));
  const submission: Attempt = {
    ...main,
    correct: null,
    answer: { type: 'text', value: '  ' },
    assets: [{ id: 45, filename: 'essay.pdf', mime: 'application/pdf' }],
  };
  update({ ...work, kind: 'open', status: 'submitted', attempts: [submission] });
  expect(screen.getByText('Ответ во вложениях')).toBeTruthy();
  expect(screen.queryByText('Пустой ответ')).toBeNull();
  expect(screen.getByRole('link', { name: 'essay.pdf' }).getAttribute('href')).toBe('/api/v2/assets/45');
  update({
    ...work,
    kind: 'open',
    status: 'submitted',
    attempts: [{ ...submission, answer: { type: 'text', value: 'Read page 3' } }],
  });
  expect(screen.getByText('Read page 3')).toBeTruthy();
  expect(screen.queryByText('Ответ во вложениях')).toBeNull();
});

it('preserves a history comment when collapsed and allows cancelling just this edit', () => {
  const { first } = history(teacher, 'gap');
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  const old = within(first);
  fireEvent.click(old.getByText('Проверить ответ'));
  fireEvent.change(old.getByLabelText('Комментарий к попытке'), { target: { value: 'Check the verb' } });
  fireEvent.click(screen.getByText('Скрыть историю'));
  expect(canLeave()).toBe(false);
  fireEvent.click(screen.getByText('История работы'));
  expect(old.getByDisplayValue('Check the verb')).toBeTruthy();
  fireEvent.click(old.getByRole('button', { name: 'Отменить правку комментария' }));
  expect(old.getByLabelText<HTMLTextAreaElement>('Комментарий к попытке').value).toBe('');
  expect(canLeave()).toBe(true);
});

it('protects a decision drafted in history as soon as the live answer changes', () => {
  const { main, work, update, last } = history(teacher, 'gap');
  const previous = within(last);
  fireEvent.click(previous.getByText('Проверить ответ'));
  fireEvent.change(previous.getByLabelText('Пояснение'), { target: { value: 'Previous draft' } });
  update({ ...work, version: 23, attempts: [{ ...main, id: 21, number: 2 }] });
  expect(previous.getByDisplayValue<HTMLTextAreaElement>('Previous draft').readOnly).toBe(true);
  expect(previous.getByRole<HTMLButtonElement>('button', { name: 'Подтвердить решение' }).disabled).toBe(
    true,
  );
  fireEvent.click(previous.getByRole('button', { name: 'Сбросить решение' }));
  expect(previous.queryByLabelText('Пояснение')).toBeNull();
  expect(canLeave()).toBe(true);
});

it('compares a concurrent grade, cancels and clears the score without dropping the test flag', async () => {
  const { main, work, update } = history(teacher, 'gap');
  fireEvent.click(screen.getByText('Скрыть историю'));
  const graded = (score: number, version: number) => ({
    ...work,
    attempts: [{ ...main, grade: { score, is_test: true, version } }],
  });
  update(graded(0, 1));
  fireEvent.click(screen.getByText('Проверить ответ'));
  const put = vi.spyOn(api, 'PUT').mockResolvedValue({ data: {}, response: new Response() });
  const score = () => screen.getByLabelText<HTMLInputElement>('Баллы из 100');
  const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Сохранить оценку' });
  expect(score().inputMode).toBe('numeric');
  expect(score().value).toBe('0');
  expect(save().disabled).toBe(true);
  expect(screen.getByText(/Чтобы снять оценку/)).toBeTruthy();
  fireEvent.change(score(), { target: { value: '79' } });
  update(graded(67, 2));
  expect(score().value).toBe('79');
  expect(screen.getByRole('alert').textContent).toContain('Контрольная · 67 / 100');
  expect(save().disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Отменить правку оценки' }));
  expect(score().value).toBe('67');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(put).not.toHaveBeenCalled();
  fireEvent.change(score(), { target: { value: '' } });
  fireEvent.click(save());
  await screen.findByText('Сохранено');
  expect(put.mock.calls[0]?.[1]).toMatchObject({
    params: { path: { attempt_id: main.id } },
    body: { expected_version: 2, is_test: true, score: null },
  });
});

it('retries the same feedback after connection loss and clears the previous error', async () => {
  history(teacher, 'gap');
  fireEvent.click(screen.getByText('Скрыть историю'));
  fireEvent.click(screen.getByText('Проверить ответ'));
  const post = vi
    .spyOn(api, 'POST')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ data: {}, response: new Response() });
  fireEvent.change(screen.getByLabelText('Комментарий к попытке'), { target: { value: 'Readable' } });
  fireEvent.click(screen.getByRole('button', { name: 'Оставить комментарий' }));
  const retry = await screen.findByRole('button', { name: 'Повторить отправку' });
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.getByDisplayValue('Readable')).toBeTruthy();
  fireEvent.click(retry);
  await screen.findByText('Сохранено');
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(canLeave()).toBe(true);
});

it('keeps the review decision first and separate from comments and grading', async () => {
  const { main, work } = history(teacher, 'gap');
  fireEvent.click(screen.getByText('Скрыть историю'));
  fireEvent.click(screen.getByText('Проверить ответ'));
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  const grade = vi.spyOn(api, 'PUT');
  const decision = screen.getByRole('button', { name: 'Подтвердить решение' });
  const comment = screen.getByRole('button', { name: 'Оставить комментарий' });
  expect(decision.compareDocumentPosition(comment) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(comment.classList.contains('quiet')).toBe(true);
  expect(screen.getByText(/Баллы можно поставить отдельно/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Решение'), { target: { value: 'returned' } });
  fireEvent.change(screen.getByLabelText('Пояснение'), { target: { value: 'Try again' } });
  fireEvent.click(decision);
  await screen.findByText('Сохранено');
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    params: { path: { attempt_id: main.id } },
    body: { kind: 'returned', body: 'Try again', expected_version: work.version },
  });
  expect(grade).not.toHaveBeenCalled();
});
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
  const original = old.getByLabelText<HTMLTextAreaElement>('Пояснение');
  expect(original.readOnly).toBe(true);
  fireEvent.click(old.getByRole('button', { name: 'Скопировать пояснение' }));
  await old.findByText(/Текст выделен/);
  expect(original.selectionEnd - original.selectionStart).toBe(original.value.length);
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

it('keeps unsaved marks for comparison when a newer edition makes the attempt read-only', () => {
  const client = new QueryClient();
  const onDirty = vi.fn();
  const put = vi.spyOn(api, 'PUT');
  const grade = (readOnly: boolean) => (
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user: teacher, generation: 1 }}>
        <AttemptGrade attempt={{ id: 8, grade: null }} onDirty={onDirty} readOnly={readOnly} />
      </Account.Provider>
    </QueryClientProvider>
  );
  const view = render(grade(false));
  fireEvent.change(screen.getByLabelText('Баллы из 100'), { target: { value: '81' } });
  fireEvent.click(screen.getByLabelText('Контрольная работа'));
  view.rerender(grade(true));
  expect(screen.getByText(/предыдущей редакции/)).toBeTruthy();
  const score = screen.getByLabelText<HTMLInputElement>('Баллы из 100');
  const test = screen.getByLabelText<HTMLInputElement>('Контрольная работа');
  expect([score.value, test.checked]).toEqual(['81', true]);
  expect(score.disabled && test.disabled).toBe(true);
  fireEvent.submit(score.form!);
  expect(put).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Отменить правку оценки' }));
  expect(onDirty).toHaveBeenLastCalledWith('grade', false);
  expect(screen.queryByLabelText('Баллы из 100')).toBeNull();
  expect(screen.getByText(/предыдущей редакции/)).toBeTruthy();
});
