import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../../shared/api/client';
import { Account, type Profile } from '../../shared/api/queries';
import { StudentPage } from '../../features/identity';
import type { Lesson } from '../../features/planning';
import { upcomingLessons } from './LessonRows';
import { timeDifference } from './dates';
import { Students } from './Students';
import Today from './Today';
import Works from './Works';
import type { ReviewItem } from './queue';

afterEach(cleanup);

it('shows the pupil’s time offset at the lesson, including half hours and daylight saving', () => {
  expect(timeDifference('2031-01-03T11:00:00Z', 'Asia/Kolkata', 'Europe/London')).toBe('+5:30 ч');
  expect(timeDifference('2031-06-03T11:00:00Z', 'Asia/Kolkata', 'Europe/London')).toBe('+4:30 ч');
  expect(timeDifference('2031-02-04T22:00:00Z', 'UTC', 'Europe/Moscow')).toBe('−3 ч');
});

const user: Profile = {
  id: 3,
  name: 'Преподаватель',
  role: 'teacher',
  student_id: null,
  version: 1,
  timezone: 'UTC',
  studio: {
    name: 'Тест',
    slogan: '',
    teacher: 'Преподаватель',
    timezone: 'UTC',
    messenger_url: '',
    mascot: true,
    duration: 60,
    voice_minutes: 10,
    version: 1,
  },
};
const scope = [1, user.id, user.role];
const student = {
  id: 5,
  name: 'Света',
  timezone: 'UTC',
  level: 'B1',
  linked: true,
  archived: false,
  call_url: '',
};
const meeting = {
  id: 41,
  student_id: student.id,
  title: 'В музее',
  status: 'planned',
  start: new Date(Date.now() + 2 * 86_400_000).toISOString(),
  duration: 60,
  material_id: 7,
  version: 1,
  published: false,
  series_id: 3,
  series_version: 1,
  individual_time: false,
  deleted_at: null,
  call_url: '',
} satisfies Lesson;
const work: ReviewItem = {
  id: 9,
  student_name: student.name,
  student_id: student.id,
  lesson_id: 8,
  lesson_title: 'Тема',
  block_id: 7,
  prompt: 'Complete the phrase',
  status: 'incorrect',
  due: '2027-01-15',
};
function mount(node: ReactNode, students = [student], lessons: Lesson[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: 0 } } });
  client.setQueryData([...scope, 'students', false], students);
  client.setQueryData([...scope, 'lessons', 0, 'UTC', ''], lessons);
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user, generation: 1 }}>{node}</Account.Provider>
    </QueryClientProvider>,
  );
  return client;
}

it('shows only four upcoming lessons and answers on a free day, keeping the server total', async () => {
  const items = Array.from({ length: 5 }, (_, i) => ({
    ...work,
    id: i + 1,
    prompt: 'Ответ ' + (i + 1),
  }));
  vi.spyOn(api, 'GET').mockResolvedValue({
    data: { items, total: 26, next_cursor: 'more' },
    response: new Response(),
  });
  const lessons: Lesson[] = items.map(({ id }) => ({
    id,
    title: 'Встреча ' + id,
    student_id: student.id,
    status: 'planned',
    duration: 60,
    start: new Date(Date.now() + (id + 1) * 86_400_000).toISOString(),
    material_id: id,
    version: 1,
  }));
  mount(<Today />, [student], lessons);
  expect(screen.getByRole('link', { name: 'Открыть урок' }).getAttribute('href')).toBe('#lesson/1');
  expect(screen.getByRole('heading', { name: 'Ближайшие уроки' })).toBeTruthy();
  await screen.findByText('На проверку · 26');
  expect(screen.getAllByRole('link', { name: /Встреча \d/ })).toHaveLength(4);
  expect(screen.getAllByRole('link', { name: /Ответ \d/ })).toHaveLength(4);
  expect(screen.queryByText('Ответ 5')).toBeNull();
});

it.each([
  ['', 'https://video.example/pupil', 'https://video.example/pupil'],
  ['https://video.example/lesson', 'https://video.example/pupil', 'https://video.example/lesson'],
  ['', 'http://video.example/pupil', null],
  ['javascript:void(0)', 'https://video.example/pupil', null],
] as const)(
  'checks the lesson link %s or pupil link %s before showing a video call',
  async (lessonUrl, pupilUrl, expected) => {
    vi.spyOn(api, 'GET').mockResolvedValue({
      data: { items: [], total: 0, next_cursor: null },
      response: new Response(),
    });
    mount(<Today />, [{ ...student, call_url: pupilUrl }], [{ ...meeting, call_url: lessonUrl }]);
    await screen.findByText(/Всё проверено/);
    const link = screen.queryByRole('link', { name: 'Видеовстреча' });
    expect(link && link.getAttribute('href')).toBe(expected);
  },
);

it('keeps one dirty meeting editor across schedule refreshes and asks before closing or switching it', async () => {
  vi.spyOn(api, 'GET').mockResolvedValue({
    data: { items: [], total: 0, next_cursor: null },
    response: new Response(),
  });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const other = { ...meeting, id: 42, title: 'В парке' };
  const client = mount(<Today />, [student], [meeting, other]);
  await screen.findByText(/Всё проверено/);
  fireEvent.click(screen.getByRole('button', { name: 'Изменить занятие · В музее' }));
  const duration = screen.getByLabelText<HTMLInputElement>('Минуты');
  fireEvent.change(duration, { target: { value: '35' } });
  fireEvent.click(screen.getByRole('button', { name: 'Свернуть · В музее' }));
  fireEvent.click(screen.getByRole('button', { name: 'Изменить занятие · В парке' }));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(screen.getAllByRole('button', { name: 'Изменить встречу' })).toHaveLength(1);
  expect(duration.isConnected && duration.value).toBe('35');

  client.setQueryData(
    [...scope, 'lessons', 0, 'UTC', ''],
    [{ ...other, start: new Date().toISOString() }, meeting],
  );
  await screen.findByRole('heading', { name: 'Расписание на сегодня' });
  expect(screen.queryByRole('link', { name: /В музее/ })).toBeNull();
  expect(duration.isConnected && duration.value).toBe('35');
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
  expect(confirm).toHaveBeenCalledTimes(3);
  expect(duration.isConnected && duration.value).toBe('35');
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Изменить занятие · В парке' }));
  expect(confirm).toHaveBeenCalledTimes(4);
  expect(screen.getByLabelText<HTMLInputElement>('Минуты').value).toBe('60');
  fireEvent.click(screen.getByRole('button', { name: 'Свернуть · В парке' }));
  expect(screen.queryByRole('button', { name: 'Изменить встречу' })).toBeNull();
  expect(confirm).toHaveBeenCalledTimes(4);
});

it('links straight to enrolment when no one is in the studio', async () => {
  vi.spyOn(api, 'GET').mockResolvedValue({
    data: { items: [], total: 0, next_cursor: null },
    response: new Response(),
  });
  mount(<Today />, []);
  expect(screen.getByRole('link', { name: 'Добавить ученика' }).getAttribute('href')).toBe('#students');
  expect(screen.queryByRole('link', { name: 'План на месяц' })).toBeNull();
  await screen.findByText(/Всё проверено/);
});

it('pages through the teacher queue without loading every student’s assignments', async () => {
  const get = vi
    .spyOn(api, 'GET')
    .mockResolvedValueOnce({
      data: { items: [work], next_cursor: 'more', total: 26 },
      response: new Response(),
    })
    .mockResolvedValueOnce({
      data: { items: [{ ...work, id: 10, prompt: 'Second page' }], next_cursor: null, total: 26 },
      response: new Response(),
    });
  mount(<Works studentId={0} />);
  const link = await screen.findByRole('link', { name: /Света.*Complete the phrase.*Есть ошибка/ });
  expect(link.getAttribute('href')).toBe('#work/8/7');
  expect(screen.getByText('На проверку · 26')).toBeTruthy();
  expect(get).toHaveBeenCalledExactlyOnceWith(
    '/api/v2/review-queue',
    expect.objectContaining({ params: { query: { limit: 25 } } }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Следующие работы' }));
  await screen.findByText('Second page');
  expect(get).toHaveBeenLastCalledWith(
    '/api/v2/review-queue',
    expect.objectContaining({ params: { query: { limit: 25, cursor: 'more' } } }),
  );
  expect(screen.queryByText(work.prompt)).toBeNull();
});

it('hides a stale queue when access is revoked and retries to a genuinely empty list', async () => {
  vi.spyOn(api, 'GET')
    .mockResolvedValueOnce({
      data: { items: [work], next_cursor: null, total: 1 },
      response: new Response(),
    })
    .mockRejectedValueOnce(new RequestError(403, 'denied', 'Нет доступа'))
    .mockResolvedValueOnce({
      data: { items: [], next_cursor: null, total: 0 },
      response: new Response(),
    });
  const client = mount(<Works studentId={0} />);
  await screen.findByText(work.prompt);
  await act(() => client.invalidateQueries({ queryKey: [...scope, 'review-queue'] }));
  await screen.findByRole('alert');
  expect(screen.queryByText(work.prompt)).toBeNull();
  expect(screen.queryByText(/Всё проверено/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Повторить запрос' }));
  await screen.findByText(/Всё проверено/);
});

it('does not silently substitute the first student for an unavailable profile', () => {
  const get = vi.spyOn(api, 'GET');
  mount(<Works studentId={12} />);
  expect(screen.getByRole('link', { name: 'Вернуться к общей очереди' }).getAttribute('href')).toBe(
    '#works',
  );
  expect(get).not.toHaveBeenCalled();
});

it('requests the same queue scoped to a student instead of inferring pending work from their history', async () => {
  const get = vi.spyOn(api, 'GET').mockResolvedValueOnce({
    data: { items: [work], next_cursor: null, total: 1 },
    response: new Response(),
  });
  mount(<Works studentId={student.id} />);
  await screen.findByText(work.prompt);
  expect(screen.getByRole('button', { name: 'На проверке · 1' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  expect(get).toHaveBeenCalledExactlyOnceWith(
    '/api/v2/review-queue',
    expect.objectContaining({ params: { query: { limit: 25, student_id: student.id } } }),
  );
});

it('opens the enrolment fields immediately for an empty studio', () => {
  mount(<Students />, []);
  expect(screen.getByRole('textbox', { name: 'Имя' })).toBeTruthy();
  expect(screen.getByLabelText('Часовой пояс')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Добавить ученика' }).getAttribute('type')).toBe('submit');
});

it('shows archived details and private notes as text until the pupil is restored', async () => {
  const archived = {
    ...student,
    archived: true,
    version: 5,
    goal: 'Общение',
    interests: 'Книги',
    preferences: 'Утром',
    profession: 'Архитектор',
    notes: { value: 'Заметка преподавателя' },
    continuation: { value: 'Урок три' },
    revision: { value: 'Спряжения' },
  };
  vi.spyOn(api, 'GET')
    .mockResolvedValueOnce({ data: archived, response: new Response() })
    .mockResolvedValueOnce({
      data: { ...archived, archived: false, version: 6 },
      response: new Response(),
    });
  const restore = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() });
  mount(<StudentPage id={student.id}>Занятия ученика</StudentPage>);
  await screen.findByText('Книги');
  for (const text of ['Заметка преподавателя', 'Урок три', 'Спряжения']) {
    expect(screen.getByText(text)).toBeTruthy();
  }
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByText('Изменить анкету')).toBeNull();
  expect(screen.queryByText('Занятия ученика')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Сохранить' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Восстановить' }));
  expect(restore).toHaveBeenCalledExactlyOnceWith('/api/v2/students/{student_id}/restore', {
    params: { path: { student_id: student.id } },
    body: { expected_version: archived.version },
  });
  await screen.findByText('Изменить анкету');
  expect(screen.getByLabelText<HTMLTextAreaElement>('Личные заметки').value).toBe(
    'Заметка преподавателя',
  );
  expect(screen.getByText('Занятия ученика')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Восстановить' })).toBeNull();
});

it('includes an ongoing class across midnight, excluding ended and cancelled classes', () => {
  const lesson: Lesson = {
    id: 4,
    title: 'Встреча',
    student_id: 5,
    material_id: 6,
    version: 1,
    duration: 60,
    start: '2027-02-01T23:30:00Z',
    status: 'planned',
  };
  const now = Date.parse('2027-02-02T00:00:00Z');
  expect(
    upcomingLessons(
      [{ ...lesson, id: 2, duration: 30 }, { ...lesson, id: 3, status: 'cancelled' }, lesson],
      now,
    ),
  ).toEqual([lesson]);
});
