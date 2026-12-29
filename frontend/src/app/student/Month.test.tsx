import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Account, type Profile } from '../../shared/api/queries';
import Calendar from '../Calendar';
import Study from '../Study';
import { useRoute } from '../route';

afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
});

function Page() {
  const { section, id, month } = useRoute();
  return section === 'calendar' ? (
    <Calendar studentId={id} month={month} />
  ) : (
    <Study section="progress" id={id} month={month} />
  );
}

function show(hash: string, role: 'student' | 'teacher' = 'student') {
  const user: Profile = {
    id: 2,
    role,
    student_id: role === 'student' ? 3 : null,
    name: 'Test',
    timezone: 'UTC',
    version: 1,
  };
  history.replaceState(null, '', '/' + hash);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  const scope = [1, user.id, role];
  client.setQueryData(
    [...scope, 'students', false],
    role === 'teacher' ? [{ id: 3, name: 'Student' }] : [],
  );
  client.setQueryData(
    [...scope, 'plans', 3],
    [
      { month: '2038-02', goal: 'Introduce yourself' },
      { month: '2038-03', goal: 'Ask for directions' },
      { month: '2038-04', goal: '  ' },
    ],
  );
  for (const month of ['2038-02', '2038-03', '2038-04']) {
    client.setQueryData([...scope, 'lessons', 0, 'UTC', month], []);
    client.setQueryData([...scope, 'report', 3, month], {
      id: 3,
      month,
      published: true,
      text: 'Report ' + month,
      version: 1,
    });
  }
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>
        <Page />
      </Account.Provider>
    </QueryClientProvider>,
  );
}

function changeMonth(month: string) {
  fireEvent.change(screen.getByLabelText('Месяц'), { target: { value: month } });
}

it('shows only the signed-in pupil’s public goal for the selected month, even without lessons', async () => {
  show('#calendar/99/0/2038-02');
  expect(screen.getByRole('heading', { name: 'Цель месяца' })).toBeTruthy();
  expect(screen.getByText('Introduce yourself')).toBeTruthy();
  expect(screen.queryByText('Ask for directions')).toBeNull();
  changeMonth('2038-03');
  await screen.findByText('Ask for directions');
  expect(screen.queryByText('Introduce yourself')).toBeNull();
  changeMonth('2038-04');
  await waitFor(() => expect(screen.queryByText('Цель месяца')).toBeNull());
});

it('restores the report with browser history and writes the signed-in pupil ID into the link', async () => {
  show('#progress/99/2038-02');
  expect(screen.getByText('Report 2038-02')).toBeTruthy();
  changeMonth('2038-03');
  await screen.findByText('Report 2038-03');
  expect(location.hash).toBe('#progress/3/2038-03');
  history.back();
  await screen.findByText('Report 2038-02');
  expect(screen.getByLabelText<HTMLInputElement>('Месяц').value).toBe('2038-02');
});

it('keeps unsaved teacher feedback when a month change is cancelled', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  show('#progress/3/2038-02', 'teacher');
  const draft = screen.getByLabelText<HTMLTextAreaElement>('Комментарий к результатам');
  fireEvent.change(draft, { target: { value: 'New comment' } });
  changeMonth('2038-03');
  await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  await waitFor(() => expect(location.hash).toBe('#progress/3/2038-02'));
  expect(screen.getByLabelText<HTMLInputElement>('Месяц').value).toBe('2038-02');
  expect(draft.isConnected && draft.value).toBe('New comment');
  changeMonth('2038-03');
  await screen.findByDisplayValue('Report 2038-03');
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(location.hash).toBe('#progress/3/2038-03');
});
