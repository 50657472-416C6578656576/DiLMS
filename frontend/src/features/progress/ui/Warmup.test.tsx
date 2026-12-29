import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { Warmups } from './Progress';
import type { Mistake, Teacher } from './Warmup';

afterEach(cleanup);

const choice: Teacher['blocks'][number] = {
  id: 22,
  version: 3,
  revision_id: 44,
  kind: 'choice',
  prompt: 'She … here.',
  options: [
    { id: 11, text: 'live' },
    { id: 12, text: 'lives' },
  ],
  answer_key: [12],
  skill: 'Глаголы',
  hint: 'Личная подсказка к старому вопросу',
  minutes: 1,
  url: '',
  visible: false,
  assignment: null,
  assets: [],
  warmup: false,
};
const room: Teacher = {
  role: 'teacher',
  lesson: {
    id: 1,
    version: 2,
    material_id: 3,
    material_version: 4,
    title: 'Город',
    status: 'planned',
    student_id: 5,
    call_url: '',
    duration: 60,
    published: false,
    start: '2031-02-04T10:00:00Z',
  },
  blocks: [
    choice,
    { ...choice, id: 23, kind: 'open', prompt: 'Свободный ответ', answer_key: [], options: [] },
  ],
  classroom: { epoch: 0, open: false, relay: false, until: null },
  continuation: '',
  outline: [],
  private_note: '',
  profile_progress: {
    continuation: { value: '', version: null },
    revision: { value: '', version: null },
  },
  revision: '',
  summary: '',
};
const mistake: Mistake = {
  id: 7,
  student_id: 5,
  version: 6,
  material_id: null,
  assignment_id: null,
  attempt_id: null,
  manual_answer: 'Исходный ответ ученика',
  note: 'Личная заметка учителя',
  category: 'other',
  correction: 'Исправление преподавателя',
  skill: 'Формы глагола',
  resolved: false,
};
const saved: Mistake = {
  ...mistake,
  branch_version: 0,
  warmup: {
    kind: 'choice',
    prompt: 'He … in a village.',
    options: choice.options,
    answer_key: [12],
    hint: 'Посмотрите на подлежащее',
  },
};
const target = {
  lesson_id: 1,
  lesson_version: 2,
  material_id: 3,
  material_version: 4,
  expected_version: 6,
};
function setup(items: Mistake[] = [mistake], role: Profile['role'] = 'teacher') {
  const post = vi
    .spyOn(api, 'POST')
    .mockResolvedValue({ data: { id: 99, version: 2 }, response: new Response() });
  const user: Profile = {
    id: 8,
    role,
    name: 'Тест',
    timezone: 'UTC',
    student_id: role === 'student' ? 5 : null,
    version: 1,
  };
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  const refresh = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const scope = [2, user.id, role, 'mistakes', room.lesson.student_id];
  client.setQueryData(scope, items);
  const tree = (lesson: Teacher['lesson']) => (
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 2 }}>
        <Warmups room={{ ...room, lesson }} />
      </Account.Provider>
    </QueryClientProvider>
  );
  const { rerender } = render(tree(room.lesson));
  return {
    post,
    refresh,
    setLibrary: (version: number, prompt = 'My brother … abroad.') =>
      client.setQueryData(
        [2, user.id, role, 'library'],
        [
          { id: 55, title: 'Школа', category: 'lesson', version, blocks: [choice] },
          {
            id: 56,
            title: 'Глаголы',
            level: 'A1',
            category: 'exercise',
            version,
            blocks: [
              { ...choice, kind: 'text', prompt: 'Без проверки', answer_key: [] },
              { ...choice, prompt },
            ],
          },
        ],
      ),
    updateLesson: (fields: Partial<Teacher['lesson']>) => rerender(tree({ ...room.lesson, ...fields })),
    updateMistake: (next: Mistake) => client.setQueryData(scope, [next]),
  };
}

function button(name: string) {
  return screen.getByRole<HTMLButtonElement>('button', { name });
}
function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

it.each(['student', 'support'] as const)(
  'does not request or render teacher mistakes for %s, even with cached data',
  (role) => {
    const get = vi.spyOn(api, 'GET');
    setup([mistake], role);
    expect(get).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Разминка по ошибкам')).toBeNull();
    expect(screen.queryByText(/Исходный ответ ученика/)).toBeNull();
  },
);

it('limits warmups to pending mistakes of this pupil and planned lessons, keeping oral capture available', () => {
  const { updateLesson } = setup([
    mistake,
    { ...mistake, id: 8, resolved: true, skill: 'Закрепили' },
    { ...mistake, id: 9, student_id: 4, skill: 'Чужая ошибка' },
  ]);
  expect(screen.queryByText('Чужая ошибка')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Закрепили' })).toBeNull();
  expect(button('Подготовить разминку')).toBeTruthy();
  updateLesson({ status: 'completed' });
  expect(screen.queryByRole('button', { name: 'Подготовить разминку' })).toBeNull();
  expect(screen.getByText('Записать устную ошибку')).toBeTruthy();
});

it('previews the saved question and hint, then confirms by reference without sending private text', async () => {
  const { post, refresh } = setup([saved]);
  const open = button('Проверить задание');
  fireEvent.click(open);
  expect(document.activeElement).toBe(screen.getByLabelText('Источник задания'));
  fireEvent.click(button('Предпросмотр'));
  const preview = within(screen.getByRole('dialog', { name: 'Разминка по ошибке' }));
  expect(preview.getByText('He … in a village.')).toBeTruthy();
  expect(preview.getByText('live · lives')).toBeTruthy();
  expect(preview.getByText('Ключ · lives')).toBeTruthy();
  expect(preview.getByText('Подсказка · Посмотрите на подлежащее')).toBeTruthy();
  expect(preview.queryByText(/Исходный ответ|Личная заметка|Исправление преподавателя/)).toBeNull();
  expect(post).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
  fireEvent.click(button('Добавить скрытый блок'));
  await screen.findByText(/Разминка добавлена/);
  expect(post).toHaveBeenCalledWith('/api/v2/mistakes/{mistake_id}/warmups', {
    params: { path: { mistake_id: 7 } },
    headers: { 'Idempotency-Key': expect.any(String) },
    body: { ...target, from_adaptation: true, branch_version: 0 },
  });
  expect(refresh).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(open);
});

it('requires a new prompt for a checkable lesson block and preserves each draft and the reviewed options', async () => {
  const { post } = setup();
  fireEvent.click(button('Подготовить разминку'));
  change('Новый вопрос с пропуском', 'Черновик');
  change('Источник задания', 'lesson');
  expect(screen.queryByRole('option', { name: /Свободный ответ/ })).toBeNull();
  change('Упражнение урока', '22');
  expect(screen.getByText('Ключ · lives')).toBeTruthy();
  expect(button('Предпросмотр').disabled).toBe(true);
  change('Новая формулировка', '  SHE   … here. ');
  expect(button('Предпросмотр').disabled).toBe(true);
  change('Новая формулировка', 'My aunt … abroad.');
  change('Источник задания', 'new');
  expect(screen.getByDisplayValue('Черновик')).toBeTruthy();
  change('Источник задания', 'lesson');
  expect(screen.getByDisplayValue('My aunt … abroad.')).toBeTruthy();
  fireEvent.click(button('Предпросмотр'));
  expect(screen.getByText('Ключ · lives')).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(button('Закрыть'));
  fireEvent.click(button('Продолжить редактирование'));
  fireEvent.click(button('Добавить скрытый блок'));
  await screen.findByText(/Разминка добавлена/);
  expect(post.mock.calls[0]?.[1]).toEqual({
    params: { path: { mistake_id: 7 } },
    headers: { 'Idempotency-Key': expect.any(String) },
    body: {
      ...target,
      kind: 'choice',
      prompt: 'My aunt … abroad.',
      options: choice.options,
      answer_key: [12],
    },
  });
});

it('retains the new prompt across a stale preview, retries the reviewed command with one key and returns after success', async () => {
  const { post, updateLesson } = setup();
  post.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(button('Подготовить разминку'));
  change('Новый вопрос с пропуском', 'We … happy.');
  change('Правильный ответ', 'are\n\n were ');
  fireEvent.click(button('Предпросмотр'));
  expect(screen.getByText('Ключ · are · were')).toBeTruthy();
  updateLesson({ material_version: 5 });
  expect(button('Добавить скрытый блок').disabled).toBe(true);
  expect(screen.getByRole('alert').textContent).toContain('изменились');
  fireEvent.click(button('Изменить задание'));
  expect(screen.getByDisplayValue('We … happy.')).toBeTruthy();
  fireEvent.click(button('Предпросмотр'));
  fireEvent.click(button('Добавить скрытый блок'));
  const retry = await screen.findByRole('button', { name: 'Повторить отправку' });
  expect(screen.queryByText(/Разминка добавлена/)).toBeNull();
  expect(screen.getByText('We … happy.')).toBeTruthy();
  updateLesson({ material_version: 6 });
  expect(screen.getByText(/Повтор отправит тот же запрос/)).toBeTruthy();
  expect(retry.hasAttribute('disabled')).toBe(false);
  fireEvent.click(retry);
  await screen.findByText(/Разминка добавлена/);
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
  expect(post.mock.calls[1]?.[1]).toEqual({
    params: { path: { mistake_id: 7 } },
    headers: { 'Idempotency-Key': expect.any(String) },
    body: {
      ...target,
      material_version: 5,
      kind: 'gap',
      prompt: 'We … happy.',
      options: [],
      answer_key: ['are', 'were'],
    },
  });
});

it('does not submit a replacement adaptation that was not reviewed', async () => {
  const { post, updateMistake } = setup([saved]);
  fireEvent.click(button('Проверить задание'));
  fireEvent.click(button('Предпросмотр'));
  updateMistake({ ...saved, branch_version: 1 });
  await screen.findByRole('alert');
  expect(button('Добавить скрытый блок').disabled).toBe(true);
  fireEvent.click(button('Добавить скрытый блок'));
  expect(post).not.toHaveBeenCalled();
});

it('retains the draft if a lesson is completed while the teacher edits it', () => {
  const { post, updateLesson } = setup();
  fireEvent.click(button('Подготовить разминку'));
  change('Новый вопрос с пропуском', 'She … nice.');
  change('Правильный ответ', 'is');
  updateLesson({ status: 'completed', version: 3 });
  expect(screen.getByDisplayValue('She … nice.')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('Добавить разминку нельзя');
  expect(button('Предпросмотр').disabled).toBe(true);
  fireEvent.click(button('Закрыть'));
  fireEvent.click(button('Закрыть без сохранения'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it('records a private oral mistake in this lesson, retaining the submission and focus on retry', async () => {
  const { post } = setup([]);
  const trigger = button('Записать устную ошибку');
  fireEvent.click(trigger);
  expect(document.activeElement).toBe(screen.getByLabelText('Исходный ответ'));
  change('Исходный ответ', 'He go');
  change('Исправление', 'He goes');
  change('Категория', 'grammar');
  change('Личная заметка', 'Обсудить глаголы');
  expect(post).not.toHaveBeenCalled();
  post.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(button('Добавить в журнал'));
  const retry = await screen.findByRole('button', { name: 'Повторить отправку' });
  expect(screen.getByDisplayValue('He go')).toBeTruthy();
  fireEvent.click(retry);
  await screen.findByText('Ошибка добавлена в журнал');
  expect(post.mock.calls[0]).toEqual([
    '/api/v2/mistakes',
    {
      headers: { 'Idempotency-Key': expect.any(String) },
      body: {
        student_id: 5,
        material_id: 3,
        manual_answer: 'He go',
        correction: 'He goes',
        category: 'grammar',
        note: 'Обсудить глаголы',
        skill: '',
        resolved: false,
        due: null,
      },
    },
  ]);
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);
  expect(screen.getByLabelText<HTMLTextAreaElement>('Исходный ответ').value).toBe('');
});

it('limits the initial list, links to the pupil journal and allows marking a skill as mastered after an oral check', async () => {
  const patch = vi
    .spyOn(api, 'PATCH')
    .mockResolvedValue({ data: { id: 10, version: 7 }, response: new Response() });
  setup(Array.from({ length: 4 }, (_, i) => ({ ...mistake, id: i + 7, skill: 'Навык ' + (i + 1) })));
  expect(screen.getByRole('link', { name: 'Журнал ошибок' }).getAttribute('href')).toBe('#progress/5');
  expect(screen.getByText('К повторению · 4')).toBeTruthy();
  expect(screen.queryByText('Навык 4')).toBeNull();
  fireEvent.click(button('Ещё ошибок · 1'));
  const row = within(screen.getByText('Навык 4').closest('article')!);
  fireEvent.click(row.getByRole('button', { name: 'Изменить запись' }));
  fireEvent.click(screen.getByLabelText('Закрепили'));
  expect(patch).not.toHaveBeenCalled();
  fireEvent.click(button('Сохранить запись'));
  await screen.findByText(/Запись обновлена/);
  expect(patch).toHaveBeenCalledWith('/api/v2/mistakes/{mistake_id}', {
    params: { path: { mistake_id: 10 } },
    body: {
      expected_version: 6,
      skill: 'Навык 4',
      category: 'other',
      correction: mistake.correction,
      note: mistake.note,
      due: null,
      resolved: true,
    },
  });
  fireEvent.click(button('Свернуть список'));
  expect(screen.queryByText('Навык 4')).toBeNull();
});

it('uses the pupil calendar for repeat dates, allowing a different lesson on the same UTC day', async () => {
  vi.spyOn(api, 'GET').mockResolvedValue({
    data: { id: 5, timezone: 'Pacific/Kiritimati' },
    response: new Response(),
  });
  const { updateLesson } = setup([{ ...mistake, due: '2031-02-05' }]);
  await screen.findByRole('button', { name: 'Подготовить разминку' });
  updateLesson({ start: '2031-02-04T09:30:00Z' });
  expect(screen.getByText('Срок повторения наступит после урока.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Подготовить разминку' })).toBeNull();
  expect(button('Изменить запись')).toBeTruthy();
});

it('uses only reviewed exercise content from the bank, blocking a changed example before confirmation', async () => {
  const get = vi.spyOn(api, 'GET');
  const { post, setLibrary } = setup();
  fireEvent.click(button('Подготовить разминку'));
  expect(get).not.toHaveBeenCalled();
  setLibrary(1);
  change('Источник задания', 'library');
  expect(screen.queryByRole('option', { name: /Без проверки|Школа/ })).toBeNull();
  change('Упражнение из банка', '56/1');
  expect(screen.getByText('Ключ · lives')).toBeTruthy();
  fireEvent.click(button('Предпросмотр'));
  expect(post).not.toHaveBeenCalled();
  setLibrary(2, 'His cousin … in London.');
  await screen.findByRole('alert');
  expect(button('Добавить скрытый блок').disabled).toBe(true);
  fireEvent.click(button('Изменить задание'));
  expect(screen.getByDisplayValue('His cousin … in London.')).toBeTruthy();
  fireEvent.click(button('Предпросмотр'));
  expect(screen.queryByText(choice.hint)).toBeNull();
  fireEvent.click(button('Добавить скрытый блок'));
  await screen.findByText(/Разминка добавлена/);
  expect(post.mock.calls[0]?.[1]).toEqual({
    params: { path: { mistake_id: 7 } },
    headers: { 'Idempotency-Key': expect.any(String) },
    body: {
      ...target,
      kind: 'choice',
      prompt: 'His cousin … in London.',
      options: choice.options,
      answer_key: [12],
    },
  });
});

it('offers a retry when the bank fails to load and keeps a separate new question draft', async () => {
  const get = vi
    .spyOn(api, 'GET')
    .mockRejectedValueOnce(new RequestError(503, 'busy', 'Банк недоступен'))
    .mockResolvedValueOnce({ data: { items: [], next_cursor: null }, response: new Response() });
  setup();
  fireEvent.click(button('Подготовить разминку'));
  change('Новый вопрос с пропуском', 'My draft');
  change('Источник задания', 'library');
  await screen.findByText('Банк недоступен');
  expect(button('Предпросмотр').disabled).toBe(true);
  fireEvent.click(button('Повторить запрос'));
  await screen.findByText(/В банке пока нет/);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(get).toHaveBeenCalledTimes(2);
  change('Источник задания', 'new');
  expect(screen.getByDisplayValue('My draft')).toBeTruthy();
});
