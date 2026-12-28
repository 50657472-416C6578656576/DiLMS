import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../../shared/api/client';
import { Account, type Profile } from '../../../shared/api/queries';
import { hasUnsavedChanges } from '../../../shared/lib/navigation';
import { ReportEditor } from './ReportEditor';

const user: Profile = {
  id: 2,
  name: 'Преподаватель',
  role: 'teacher',
  timezone: 'UTC',
  student_id: null,
  version: 1,
};
const path = { student_id: 7, month: '2031-02' };
const report = { id: 12, month: path.month, text: 'Успехи', version: 0, published: false };

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function openReport(source: typeof report | null) {
  const client = new QueryClient();
  const refresh = vi.spyOn(client, 'invalidateQueries');
  const view = (current: typeof source, target = path) => (
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <ReportEditor path={target} report={current} />
      </Account.Provider>
    </QueryClientProvider>
  );
  const { rerender } = render(view(source));
  const field = screen.getByLabelText<HTMLTextAreaElement>('Комментарий к результатам');
  return {
    field,
    refresh,
    edit: (value: string) => fireEvent.change(field, { target: { value } }),
    update: (next: typeof source, target = path) => rerender(view(next, target)),
  };
}
const preview = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Предпросмотр отчёта' });

it('waits for confirmation of the latest input before previewing or explicitly publishing a first draft', async () => {
  const { field, edit, update } = openReport(null);
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const next = { ...report, text: 'Успехи в чтении', version: 1 };
  const put = vi
    .spyOn(api, 'PUT')
    .mockResolvedValueOnce({ data: report, response: new Response() })
    .mockImplementationOnce(async () => {
      await waiting;
      return { data: next, response: new Response() };
    });
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  expect(screen.queryByText('Сохранить черновик')).toBeNull();
  edit(report.text);
  fireEvent.blur(field);
  await screen.findByText('Сохранено');
  expect(put.mock.calls[0]?.[1]).toMatchObject({
    params: { path },
    body: { expected_version: null, text: report.text },
  });
  expect(preview().disabled).toBe(false);
  edit(next.text);
  expect(preview().disabled).toBe(true);
  fireEvent.blur(field);
  expect(put.mock.calls[1]?.[1]).toMatchObject({ body: { expected_version: 0, text: next.text } });
  update(report);
  expect(preview().disabled).toBe(true);
  expect(hasUnsavedChanges()).toBe(true);
  expect(screen.getByDisplayValue(next.text)).toBe(field);
  await act(async () => release());
  expect(hasUnsavedChanges()).toBe(false);
  fireEvent.click(preview());
  expect(screen.getByText('Так увидит ученик')).toBeTruthy();
  expect(screen.getByText(next.text)).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Опубликовать'));
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  expect(post.mock.calls[0]?.[1]).toMatchObject({
    params: { path: { report_id: report.id } },
    body: { expected_version: 1, published: true },
  });
});

it('keeps preview locked after reverting in flight until the reverted value is confirmed', async () => {
  const { field, edit } = openReport(report);
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const put = vi
    .spyOn(api, 'PUT')
    .mockImplementationOnce(async () => {
      await waiting;
      throw new Error('offline');
    })
    .mockResolvedValueOnce({ data: { ...report, version: 1 }, response: new Response() });
  edit('Промежуточный текст');
  fireEvent.blur(field);
  edit(report.text);
  await act(async () => release());
  expect(preview().disabled).toBe(true);
  expect(hasUnsavedChanges()).toBe(true);
  fireEvent.click(screen.getByText('Повторить отправку'));
  await screen.findByText('Сохранено');
  expect(put.mock.calls[1]?.[1]).toMatchObject({ body: { expected_version: 0, text: report.text } });
  expect(preview().disabled).toBe(false);
});

it('holds a conflicted report until the teacher explicitly loads the refreshed version', async () => {
  const { field, edit, update, refresh } = openReport(report);
  const put = vi
    .spyOn(api, 'PUT')
    .mockRejectedValueOnce(new RequestError(409, 'report.changed', 'Отчёт изменился'));
  edit('В работе');
  fireEvent.blur(field);
  await screen.findByText('Отчёт изменился');
  expect(refresh).toHaveBeenCalledWith({
    queryKey: [1, user.id, user.role, 'report', path.student_id, path.month],
  });
  update({ ...report, text: 'Новый текст', version: 1 });
  expect(screen.getByText('На сервере · Новый текст')).toBeTruthy();
  expect(screen.getByDisplayValue('В работе')).toBe(field);
  expect(preview().disabled).toBe(true);
  fireEvent.click(screen.getByText('Загрузить с сервера'));
  expect(screen.getByDisplayValue('Новый текст')).toBe(field);
  expect(preview().disabled).toBe(false);
  expect(put).toHaveBeenCalledOnce();
});

it('does not save intermediate composition or carry a pending timer to another month or pupil', async () => {
  vi.useFakeTimers();
  const put = vi.spyOn(api, 'PUT');
  const { field, edit, update } = openReport(report);
  fireEvent.compositionStart(field);
  edit('Новая строка');
  await act(() => vi.advanceTimersByTimeAsync(900));
  expect(put).not.toHaveBeenCalled();
  edit('Новая строка отчёта');
  fireEvent.compositionEnd(field);
  update(null, { ...path, month: '2031-03' });
  const empty = screen.getByLabelText<HTMLTextAreaElement>('Комментарий к результатам');
  expect(empty.value).toBe('');
  fireEvent.change(empty, { target: { value: 'Другой месяц' } });
  update(null, { student_id: 9, month: '2031-03' });
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(put).not.toHaveBeenCalled();
  expect(hasUnsavedChanges()).toBe(false);
});
