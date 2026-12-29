import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../shared/api/client';
import { Account, type Profile } from '../../shared/api/queries';
import { useWarnOnLeave } from '../../shared/lib/navigation';
import { useRoute } from '../route';
import Study from '../Study';
import Calendar from '../Calendar';
import Works from '../teacher/Works';
import TeacherToday from '../teacher/Today';
import StudentToday from '../student/Today';
import { Header } from './Header';
import { PupilNavigation } from './PupilNavigation';
import { Studio } from './Studio';
import type { Meeting } from './lessonClock';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  history.replaceState(null, '', '/');
});

const teacher: Profile = {
  id: 1,
  role: 'teacher',
  student_id: null,
  name: 'Преподаватель',
  timezone: 'UTC',
  version: 1,
};
const pupil: Profile = {
  id: 2,
  role: 'student',
  student_id: 3,
  name: 'Ученик',
  timezone: 'UTC',
  version: 1,
  messenger_url: 'https://teacher.example/contact',
};
const people = [
  { id: 3, name: 'Кирилл Тестов', archived: false },
  { id: 7, name: 'Катя Тестова', archived: false },
  { id: 9, name: 'Архив', archived: true },
];
const scope = [1, teacher.id, teacher.role];

function lesson(student_id: number, minutes: number, status = 'planned'): Meeting {
  return {
    id: student_id,
    student_id,
    start: new Date(Date.now() + minutes * 60_000).toISOString(),
    duration: 60,
    title: 'Встреча',
    status,
  };
}

function Draft() {
  const [value, setValue] = useState('');
  useWarnOnLeave(!!value);
  return (
    <input aria-label="Черновик" value={value} onChange={(event) => setValue(event.target.value)} />
  );
}

function Page({ study }: { study: boolean }) {
  const route = useRoute();
  return (
    <PupilNavigation route={route}>
      <Header section={route.section} />
      {study && route.section === 'progress' ? (
        <Study section="progress" id={route.id} month={route.month} />
      ) : (
        <Draft key={route.section + '/' + route.id} />
      )}
    </PupilNavigation>
  );
}

function show(hash: string, lessons: Meeting[] = [], user = teacher, study = false) {
  history.replaceState(null, '', '/' + hash);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  const get = vi.spyOn(api, 'GET').mockRejectedValue(new Error('Unexpected request'));
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  function view(generation: number) {
    const current = [generation, user.id, user.role];
    client.setQueryData([...current, 'home'], { unread: 0, lessons });
    client.setQueryData([...current, 'review-queue', 0, ''], { items: [], total: 0 });
    client.setQueryData([...current, 'works', 3], []);
    if (user.role === 'teacher' && !hash.startsWith('#lesson/') && !hash.startsWith('#work/'))
      client.setQueryData([...current, 'students', false], people);
    return (
      <QueryClientProvider client={client}>
        <Account.Provider key={generation} value={{ user, generation }}>
          <Studio.Provider value={{ name: 'Студия', mascot: true }}>
            <Page study={study} />
          </Studio.Provider>
        </Account.Provider>
      </QueryClientProvider>
    );
  }
  const { rerender } = render(view(1));
  return { client, get, renew: () => rerender(view(2)) };
}

function picker() {
  return screen.getByRole<HTMLSelectElement>('combobox', { name: 'Выбор ученика' });
}
function choose(id: string) {
  fireEvent.change(picker(), { target: { value: id } });
}
function links() {
  return within(screen.getByRole('navigation', { name: 'Панель ученика' }))
    .queryAllByRole('link')
    .map((item) => item.getAttribute('href'));
}
function targets(id: number) {
  return ['#words/' + id, '#progress/' + id, '#billing/' + id];
}

it('shows unanswered questions only for the selected pupil and drops cleared counts', () => {
  const { client } = show('#today');
  const key = [1, teacher.id, teacher.role, 'home'];
  act(() => {
    client.setQueryData(key, { word_questions: { 3: 2 }, lessons: [] });
  });
  choose('3');
  expect(screen.getByLabelText('Вопросы без ответа · 2').closest('a')?.getAttribute('href')).toBe(
    '#words/3',
  );
  choose('7');
  expect(screen.queryByLabelText('Вопросы без ответа · 2')).toBeNull();
  choose('3');
  act(() => {
    client.setQueryData(key, { word_questions: {}, lessons: [] });
  });
  expect(screen.queryByLabelText('Вопросы без ответа · 2')).toBeNull();
});

it('uses a current lesson across midnight and switches exactly when it ends, without polling', () => {
  vi.useFakeTimers({ now: new Date('2038-05-07T00:00:00Z') });
  const { client, get } = show('#today');
  act(() => {
    client.setQueryData(
      [...scope, 'lessons', 0, 'UTC', ''],
      [
        lesson(3, 25),
        lesson(9, -53),
        lesson(3, -60),
        lesson(3, -55, 'cancelled'),
        lesson(3, -43, 'completed'),
        lesson(7, -59.9),
        lesson(7, 45),
      ],
    );
  });
  expect(links()).toEqual(targets(7));
  expect(picker().value).toBe('auto');
  expect(screen.queryByRole('option', { name: 'Архив' })).toBeNull();
  act(() => vi.advanceTimersByTime(6000));
  expect(links()).toEqual(targets(3));
  expect(get).not.toHaveBeenCalled();
});

it('keeps the teacher banner and panel together across lesson boundaries without duplicate links', () => {
  vi.useFakeTimers({ now: new Date('2038-05-07T10:00:00Z') });
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData([...scope, 'students', false], people);
  client.setQueryData([...scope, 'lessons', 0, 'UTC', ''], [lesson(3, 5), lesson(7, -59.9)]);
  client.setQueryData([...scope, 'home'], { unread: 0, lessons: [] });
  client.setQueryData([...scope, 'review-queue', 0, ''], { items: [], total: 0 });
  function Desk() {
    const route = useRoute();
    return (
      <PupilNavigation route={route}>
        <Header section={route.section} />
        <TeacherToday />
      </PupilNavigation>
    );
  }
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user: teacher, generation: 1 }}>
        <Desk />
      </Account.Provider>
    </QueryClientProvider>,
  );
  for (const name of ['Словарь', 'Прогресс', 'Оплата', 'ChatGPT и MCP'])
    expect(screen.getAllByRole('link', { name })).toHaveLength(1);
  const open = () => screen.getByRole('link', { name: 'Открыть урок' }).getAttribute('href');
  expect(open()).toBe('#lesson/7');
  expect(links()).toEqual(targets(7));
  act(() => vi.advanceTimersByTime(6000));
  expect(open()).toBe('#lesson/3');
  expect(links()).toEqual(targets(3));
});

it('keeps a manual choice through schedule changes and hidden panels, and lets the teacher reset it', async () => {
  const { client, renew } = show('#today', [lesson(7, 30)]);
  expect(links()).toEqual(targets(7));
  choose('3');
  act(() => {
    client.setQueryData([...scope, 'home'], { unread: 0, lessons: [lesson(7, 1)] });
  });
  expect(links()).toEqual(targets(3));
  fireEvent.click(screen.getByRole('link', { name: 'ChatGPT и MCP' }));
  await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull());
  expect(screen.getByRole('link', { name: 'ChatGPT и MCP' }).getAttribute('aria-current')).toBe('page');
  fireEvent.click(screen.getByRole('link', { name: 'Сегодня' }));
  await screen.findByRole('combobox');
  expect(links()).toEqual(targets(3));
  choose('auto');
  expect(links()).toEqual(targets(7));
  choose('3');
  renew();
  expect(links()).toEqual(targets(7));
});

it('keeps the previous manual choice under direct links and never carries an entry to another dictionary', async () => {
  show('#today', [lesson(7, 30)]);
  choose('3');
  act(() => {
    location.hash = 'words/7/28';
  });
  await waitFor(() => expect(links()).toEqual(targets(7)));
  expect(screen.getByRole('link', { name: 'Словарь' }).getAttribute('aria-current')).toBe('page');
  fireEvent.click(screen.getByRole('link', { name: 'Сегодня' }));
  await waitFor(() => expect(links()).toEqual(targets(3)));
  act(() => {
    location.hash = 'words/7/28';
  });
  await waitFor(() => expect(links()).toEqual(targets(7)));
  choose('3');
  await waitFor(() => expect(links()).toEqual(targets(3)));
  expect(location.hash).toBe('#words/3');
});

it('lets the router guard a card change once and commits the selection only on acceptance', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  show('#student/7/2038-05', [lesson(3, 30)]);
  const draft = screen.getByLabelText<HTMLInputElement>('Черновик');
  fireEvent.change(draft, { target: { value: 'Сохранить текст' } });
  expect(links()).toEqual(targets(7));
  picker().focus();
  choose('3');
  await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  expect(location.hash).toBe('#student/7/2038-05');
  expect(document.activeElement).toBe(picker());
  expect(draft.isConnected && draft.value).toBe('Сохранить текст');
  expect(links()).toEqual(targets(7));
  choose('3');
  await waitFor(() => expect(links()).toEqual(targets(3)));
  expect(location.hash).toBe('#student/3/2038-05');
  expect(document.activeElement).toBe(picker());
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(picker().value).toBe('3');
});

it('does not request an arbitrary report when the timetable is empty, the link is stale or the pupil is archived', async () => {
  const { get, client } = show('#progress', [], teacher, true);
  expect(links()).toEqual([]);
  expect(picker().disabled).toBe(false);
  expect(screen.getByText(/Выберите ученика в панели/)).toBeTruthy();
  act(() => {
    location.hash = 'progress/9';
  });
  await screen.findByText(/Прогресс недоступен/);
  expect(links()).toEqual([]);
  act(() => {
    client.setQueryData([...scope, 'students', false], []);
  });
  await screen.findByText(/Добавьте ученика/);
  expect(picker().disabled).toBe(true);
  expect(get).not.toHaveBeenCalled();
});

it('releases an archived manual choice without changing the addressee of an open page', async () => {
  const { client } = show('#today', [lesson(7, 5)]);
  choose('3');
  fireEvent.click(screen.getByRole('link', { name: 'Словарь' }));
  await waitFor(() =>
    expect(screen.getByRole('link', { name: 'Словарь' }).getAttribute('aria-current')).toBe('page'),
  );
  act(() => {
    client.setQueryData([...scope, 'students', false], [people[1]]);
  });
  await waitFor(() => expect(links()).toEqual([]));
  expect(location.hash).toBe('#words/3');
  fireEvent.click(screen.getByRole('link', { name: 'Сегодня' }));
  await waitFor(() => expect(links()).toEqual(targets(7)));
  expect(picker().value).toBe('auto');
  act(() => {
    client.setQueryData([...scope, 'students', false], people);
  });
  await screen.findByRole('option', { name: people[0]!.name });
  expect(links()).toEqual(targets(7));
});

it.each(['calendar', 'works'])('shares one active roster with the %s page', async (section) => {
  history.replaceState(null, '', '/#' + section);
  const clients = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  clients.setQueryData([...scope, 'home'], { unread: 0, lessons: [lesson(7, 5)] });
  clients.setQueryData([...scope, 'review-queue', 0, ''], { items: [], total: 0 });
  clients.setQueryData([...scope, 'lessons', 0, 'UTC', '2038-05'], []);
  const get = vi.spyOn(api, 'GET').mockResolvedValue({
    data: { items: people.slice(0, 2), next_cursor: null },
    response: new Response(),
  });
  function Desk() {
    const route = useRoute();
    return (
      <PupilNavigation route={route}>
        <Header section={route.section} />
        {section === 'calendar' ? <Calendar month="2038-05" studentId={0} /> : <Works studentId={0} />}
      </PupilNavigation>
    );
  }
  render(
    <QueryClientProvider client={clients}>
      <Account.Provider value={{ user: teacher, generation: 1 }}>
        <Desk />
      </Account.Provider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(links()).toEqual(targets(7)));
  expect(get).toHaveBeenCalledExactlyOnceWith(
    '/api/v2/students',
    expect.objectContaining({
      params: { query: { archived: false } },
    }),
  );
  choose('3');
  expect(links()).toEqual(targets(3));
  expect(location.hash).toBe('#' + section);
});

it.each(['#lesson/3', '#work/2/3'])('keeps navigation light in %s', (hash) => {
  const { get } = show(hash);
  expect(screen.queryByRole('navigation', { name: 'Панель ученика' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'ChatGPT и MCP' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Помахать панде' })).toBeTruthy();
  expect(get).not.toHaveBeenCalled();
});

it('puts practice and bookmarks before the schedule and homework, with no second Progress link', () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const keys = [1, pupil.id, pupil.role];
  client.setQueryData([...keys, 'lessons', 0, 'UTC', ''], []);
  client.setQueryData([...keys, 'works', 3], []);
  client.setQueryData([...keys, 'word-shortcut', 3], false);
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user: pupil, generation: 1 }}>
        <StudentToday />
      </Account.Provider>
    </QueryClientProvider>,
  );
  const schedule = screen.getByRole('region', { name: 'Расписание' });
  for (const name of ['Практика', 'На потом']) {
    const link = screen.getByRole('link', { name });
    expect(link.compareDocumentPosition(schedule) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  expect(screen.queryByRole('link', { name: /Прогресс/ })).toBeNull();
});

it('gives pupils a fifth Progress link, their contact and no teacher tools or new requests', () => {
  const { get } = show('#progress', [], pupil);
  const menu = within(screen.getByRole('navigation', { name: 'Основное меню' }));
  expect(menu.getAllByRole('link')).toHaveLength(5);
  expect(menu.getAllByRole('link').at(-1)?.getAttribute('href')).toBe('#progress');
  expect(menu.getByRole('link', { name: 'Прогресс' }).getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('link', { name: 'Написать преподавателю' }).getAttribute('href')).toBe(
    'https://teacher.example/contact',
  );
  expect(screen.queryByRole('link', { name: 'ChatGPT и MCP' })).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(get).not.toHaveBeenCalled();
});

it('lets the teacher pin the addressee of a direct link without switching away first', async () => {
  show('#student/7', [lesson(3, 10)]);
  expect(links()).toEqual(targets(7));
  expect(picker().value).not.toBe('7');
  choose('7');
  expect(picker().value).toBe('7');
  fireEvent.click(screen.getByRole('link', { name: 'Сегодня' }));
  await waitFor(() => expect(location.hash).toBe('#today'));
  expect(links()).toEqual(targets(7));
  choose('auto');
  expect(links()).toEqual(targets(3));
});
