import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import type { Teacher } from '../api';
import { PlanDialog } from './Plan';

afterEach(cleanup);

const user: Profile = {
  id: 1,
  name: 'Тест',
  role: 'teacher',
  student_id: null,
  timezone: 'UTC',
  version: 1,
};
const first: Teacher = {
  role: 'teacher',
  lesson: {
    id: 5,
    student_id: 6,
    title: 'Город',
    material_id: 7,
    version: 8,
    material_version: 9,
    call_url: '',
    start: '2031-02-01T10:00:00Z',
    duration: 60,
    status: 'planned',
    published: false,
  },
  blocks: [],
  summary: '',
  private_note: '',
  continuation: '',
  revision: '',
  outline: ['goals — Спросить дорогу', 'Уточнить адрес'],
  profile_progress: {
    continuation: { value: '', version: null },
    revision: { value: '', version: null },
  },
  classroom: { open: false, epoch: 0, relay: false, until: null },
};
const second: Teacher = {
  ...first,
  lesson: { ...first.lesson, material_id: 11, title: 'Музей' },
  outline: ['goals — Купить билет', 'Часы работы\nСтоимость', 'goals — Вторая цель'],
};

function openCard() {
  const close = vi.fn();
  const patch = vi
    .spyOn(api, 'PATCH')
    .mockResolvedValue({ data: { id: 11, version: 10 }, response: new Response() });
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const scope = [1, user.id, user.role, 'lesson', first.lesson.id, 'room'];
  const update = (room: Teacher) => client.setQueryData(scope, room);
  update(first);
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <PlanDialog lessonId={first.lesson.id} close={close} />
      </Account.Provider>
    </QueryClientProvider>,
  );
  return { patch, close, update };
}
function submit() {
  return screen.getByRole<HTMLButtonElement>('button', { name: 'Сохранить план' });
}

it('keeps a card draft on its original topic even if another topic has the same version, then saves only the reloaded plan', async () => {
  const { patch, close, update } = openCard();
  expect(screen.getByText(/Ученик увидит тему после публикации/)).toBeTruthy();
  const goal = screen.getByLabelText<HTMLTextAreaElement>('Цели урока');
  fireEvent.change(goal, { target: { value: 'Черновик про город' } });
  update({ ...second, lesson: { ...second.lesson, published: true } });
  const reload = await screen.findByRole('button', { name: 'Загрузить с сервера' });
  expect(screen.getByRole('alert').textContent).toContain('Тема встречи изменилась на «Музей»');
  expect(goal.isConnected && goal.value).toBe('Черновик про город');
  expect(screen.getByLabelText<HTMLInputElement>('Тема урока').value).toBe('Город');
  expect(screen.getByLabelText<HTMLTextAreaElement>('Дополнительно').value).toBe('Уточнить адрес');
  expect(submit().disabled).toBe(true);
  expect(screen.queryByRole('button', { name: 'Оставить мой вариант' })).toBeNull();
  fireEvent.submit(submit().closest('form')!);
  expect(patch).not.toHaveBeenCalled();
  fireEvent.click(reload);
  expect(screen.getByText(/Ученик увидит тему сразу после сохранения/)).toBeTruthy();
  expect(screen.getByDisplayValue('Купить билет')).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>('Тема урока').value).toBe('Музей');
  fireEvent.change(screen.getByLabelText('Тема урока'), { target: { value: 'Поход в музей' } });
  fireEvent.click(submit());
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(patch).toHaveBeenCalledExactlyOnceWith('/api/v2/materials/{material_id}', {
    params: { path: { material_id: 11 } },
    body: {
      lesson_id: 5,
      lesson_version: 8,
      expected_version: 9,
      title: 'Поход в музей',
      outline: second.outline,
    },
  });
});

it('drops an uncertain retry when the material is swapped even without an edited field', async () => {
  const { patch, update } = openCard();
  patch.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(submit());
  await screen.findByRole('button', { name: 'Повторить отправку' });
  update(second);
  await screen.findByDisplayValue('Музей');
  expect(screen.queryByRole('button', { name: 'Повторить отправку' })).toBeNull();
  fireEvent.click(submit());
  await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
  expect(patch.mock.calls[0]?.[1]).toMatchObject({ params: { path: { material_id: 7 } } });
  expect(patch.mock.calls[1]?.[1]).toMatchObject({
    params: { path: { material_id: 11 } },
    body: { title: 'Музей' },
  });
});

it.each([
  { version: 8, material_version: 10 },
  { version: 9, material_version: 9 },
])('drops the original retry when a version changes to %o', async (versions) => {
  const { patch, update } = openCard();
  patch.mockRejectedValue(new Error('offline'));
  fireEvent.change(screen.getByLabelText('Цели урока'), { target: { value: 'Черновик' } });
  fireEvent.click(submit());
  fireEvent.click(await screen.findByRole('button', { name: 'Повторить отправку' }));
  await screen.findByRole('button', { name: 'Повторить отправку' });
  expect(patch.mock.calls[1]).toEqual(patch.mock.calls[0]);
  update({
    ...first,
    lesson: { ...first.lesson, ...versions },
    outline: ['goals — Новый план'],
  });
  const reload = await screen.findByRole('button', { name: 'Загрузить с сервера' });
  expect(screen.queryByRole('button', { name: 'Повторить отправку' })).toBeNull();
  expect(screen.getByDisplayValue('Черновик')).toBeTruthy();
  fireEvent.click(reload);
  expect(screen.getByDisplayValue('Новый план')).toBeTruthy();
  fireEvent.click(submit());
  await waitFor(() => expect(patch).toHaveBeenCalledTimes(3));
  expect(patch.mock.calls[2]?.[1]).toMatchObject({
    params: { path: { material_id: 7 } },
    body: {
      lesson_version: versions.version,
      expected_version: versions.material_version,
      outline: ['goals — Новый план'],
    },
  });
});

it('does not close the new topic on a late success for the old material', async () => {
  const { patch, close, update } = openCard();
  let resolve!: () => void;
  const waiting = new Promise<void>((done) => {
    resolve = done;
  });
  patch.mockImplementationOnce(async () => {
    await waiting;
    return { data: { id: 7, version: 10 }, response: new Response() };
  });
  fireEvent.change(screen.getByLabelText('Цели урока'), { target: { value: 'Городской транспорт' } });
  fireEvent.click(submit());
  update(second);
  const reload = await screen.findByRole('button', { name: 'Загрузить с сервера' });
  resolve();
  await waitFor(() => expect(reload.matches(':disabled')).toBe(false));
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue('Городской транспорт')).toBeTruthy();
  expect(patch.mock.calls[0]?.[1]).toMatchObject({ params: { path: { material_id: 7 } } });
  fireEvent.click(reload);
  expect(screen.getByDisplayValue('Купить билет')).toBeTruthy();
});

it('keeps a draft editable across unrelated changes and uses fresh versions for the next save', async () => {
  const { patch, close, update } = openCard();
  patch.mockRejectedValueOnce(new Error('offline'));
  fireEvent.change(screen.getByLabelText('Цели урока'), { target: { value: 'Описать город' } });
  fireEvent.click(submit());
  await screen.findByRole('button', { name: 'Повторить отправку' });
  update({ ...first, lesson: { ...first.lesson, version: 9, material_version: 11 } });
  await screen.findByRole('button', { name: 'Сохранить план' });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByDisplayValue('Описать город')).toBeTruthy();
  fireEvent.click(submit());
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(patch.mock.calls[1]?.[1]).toMatchObject({
    body: {
      lesson_version: 9,
      expected_version: 11,
      outline: ['goals — Описать город', 'Уточнить адрес'],
    },
  });
});

it('compares a concurrent plan for the same topic and allows explicitly saving the local draft', async () => {
  const { patch, close, update } = openCard();
  fireEvent.change(screen.getByLabelText('Цели урока'), { target: { value: 'Свой вариант' } });
  update({
    ...first,
    lesson: { ...first.lesson, title: 'Другой заголовок', material_version: 10 },
    outline: ['goals — Другая цель'],
  });
  const keep = await screen.findByRole('button', { name: 'Оставить мой вариант' });
  expect(submit().disabled).toBe(true);
  fireEvent.click(screen.getByText('План на сервере · Другой заголовок'));
  expect(screen.getByDisplayValue('Другая цель').matches(':disabled')).toBe(true);
  expect(screen.getByDisplayValue('Свой вариант')).toBeTruthy();
  fireEvent.click(keep);
  expect(patch).not.toHaveBeenCalled();
  fireEvent.click(submit());
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(patch.mock.calls[0]?.[1]).toMatchObject({
    body: {
      title: 'Город',
      expected_version: 10,
      outline: ['goals — Свой вариант', 'Уточнить адрес'],
    },
  });
});
