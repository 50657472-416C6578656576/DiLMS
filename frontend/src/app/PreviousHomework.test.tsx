import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, RequestError } from '../shared/api/client';
import { Account, type Profile } from '../shared/api/queries';
import PreviousHomework from './PreviousHomework';
import { useRoute } from './route';

const pupil: Profile = {
  id: 2,
  role: 'student',
  student_id: 3,
  name: 'Student',
  timezone: 'UTC',
  version: 1,
  messenger_url: '',
};
const result = { data: { lesson_id: 9, block_id: 54 }, response: new Response() };

function Screen() {
  const { section, id, block, back } = useRoute();
  return section === 'homework' ? (
    <PreviousHomework revisionId={id} />
  ) : (
    <output>{[section, id, block, back].join('|')}</output>
  );
}

function show() {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  history.replaceState({ routeIndex: 3 }, '', '#homework/12');
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <Account.Provider value={{ user: pupil, generation: 1 }}>
        <Screen />
      </Account.Provider>
    </QueryClientProvider>,
  );
  return client;
}

afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
});

it('resolves a V1 revision with a single request and replaces the old link with the focused work', async () => {
  const request = vi.spyOn(api, 'GET').mockResolvedValueOnce(result);
  const length = history.length;
  show();
  await screen.findByText('work|9|54|#works/homework');
  expect(request).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledWith(
    '/api/v2/previous-homework/{revision_id}',
    expect.objectContaining({ params: { path: { revision_id: 12 } } }),
  );
  expect(location.hash).toBe('#work/9/54');
  expect(history.state).toMatchObject({ workOrigin: '#works/homework', routeIndex: 3 });
  expect(history.length).toBe(length);
});

it.each([403, 404])('offers only the list for an inaccessible link (%i)', async (status) => {
  vi.spyOn(api, 'GET').mockRejectedValueOnce(new RequestError(status, 'missing', 'Unavailable'));
  show();
  await screen.findByText('Работа по этой ссылке недоступна.');
  expect(screen.getByRole('link').getAttribute('href')).toBe('#works/homework');
  expect(location.hash).toBe('#homework/12');
});

it('allows retrying after a connection problem', async () => {
  vi.spyOn(api, 'GET').mockRejectedValueOnce(new Error()).mockResolvedValueOnce(result);
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Повторить запрос' }));
  await waitFor(() => expect(location.hash).toBe('#work/9/54'));
});

it('ignores a response after the reader has left the old link', async () => {
  vi.spyOn(api, 'GET').mockResolvedValueOnce(result);
  const client = show();
  history.replaceState(null, '', '#works/homework');
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(location.hash).toBe('#works/homework');
});
