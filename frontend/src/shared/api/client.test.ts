// @vitest-environment node
/// <reference lib="es2024.promise" />
import { beforeAll, afterEach, expect, it, vi } from 'vitest';

import type * as Transport from './client';
let client: typeof Transport;
beforeAll(async () => {
  vi.stubGlobal('location', new URL('http://127.0.0.1:5174'));
  client = await import('./client');
});
afterEach(() => {
  client.clearTransport();
  client.waitForIdentity(Promise.resolve());
  vi.restoreAllMocks();
});
it('sends the session CSRF token even with a non-default instance cookie and preserves the command key', async () => {
  client.setCsrf('synthetic-instance-token');
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(Response.json({ version: 2, status: 'draft', assignment_id: 4 }));
  const result = await client.read(
    client.api.PUT('/api/v2/assignments/{assignment_id}/draft', {
      params: { path: { assignment_id: 4 } },
      headers: client.withKey('fixed-test-key'),
      body: { expected_version: 1, answer: { type: 'text', value: 'Example' } },
    }),
  );
  const request = fetch.mock.calls[0]?.[0];
  if (!(request instanceof Request)) throw Error('Missing request');
  expect(request.url).toBe('http://127.0.0.1:5174/api/v2/assignments/4/draft');
  expect(request.credentials).toBe('same-origin');
  expect(request.cache).toBe('no-store');
  expect(request.headers.get('X-DiLMS-Language')).toBe('ru');
  expect(request.headers.get('X-CSRFToken')).toBe('synthetic-instance-token');
  expect(request.headers.get('Idempotency-Key')).toBe('fixed-test-key');
  expect(result.version).toBe(2);
});
it('discards late teacher data even if the network ignores cancellation', async () => {
  const answer = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<void>();
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
    started.resolve();
    return answer.promise;
  });
  const request = client.read(client.api.GET('/api/v2/students'));
  await started.promise;
  client.clearTransport();
  answer.resolve(Response.json({ items: [{ name: 'Private marker' }] }));
  await expect(request).rejects.toMatchObject({ name: 'AbortError' });
});
it('discards buffered commands on account switch before the request can leave', async () => {
  const verify = Promise.withResolvers<void>();
  const send = vi.spyOn(globalThis, 'fetch');
  client.waitForIdentity(verify.promise);
  const pending = client.api.POST('/api/v2/notifications/read', { body: { keys: ['example'] } });
  await Promise.resolve();
  client.clearTransport();
  verify.resolve();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(send).not.toHaveBeenCalled();
});
it('ignores a non-JSON proxy error and honors Retry-After', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response('<p>private marker</p>', { status: 503, headers: { 'Retry-After': '4' } }),
  );
  await expect(client.api.GET('/api/v2/home')).rejects.toMatchObject({
    status: 503,
    retryAfter: 4000,
    message: 'Сервис временно недоступен.',
  });
});
it('serializes multiple attachments with one typed payload', () => {
  const body = client.multipart([new File(['A'], 'a.pdf'), new File(['B'], 'b.pdf')])({
    expected_version: 1,
  });
  expect(body.getAll('payload')).toEqual(['{"expected_version":1}']);
  expect(body.getAll('attachments')).toHaveLength(2);
});
it('does not release queued writes after an unsuccessful identity check', async () => {
  const send = vi.spyOn(globalThis, 'fetch');
  client.waitForIdentity(Promise.resolve(false));
  await expect(
    client.api.POST('/api/v2/notifications/read', { body: { keys: ['example'] } }),
  ).rejects.toMatchObject({ code: 'transport.recheck' });
  expect(send).not.toHaveBeenCalled();
});
it('uses the latest session check when two checks overlap', async () => {
  const send = vi.spyOn(globalThis, 'fetch');
  const verify = Promise.withResolvers<boolean>();
  client.waitForIdentity(verify.promise);
  const pending = client.api.POST('/api/v2/notifications/read', { body: { keys: ['example'] } });
  await Promise.resolve();
  client.waitForIdentity(Promise.resolve(false));
  verify.resolve(true);
  await expect(pending).rejects.toMatchObject({ code: 'transport.recheck' });
  expect(send).not.toHaveBeenCalled();
});
it('retains the first page metadata and reads all account pages', async () => {
  const page = vi.fn(async (cursor?: string) => ({
    items: [cursor ? 2 : 1],
    lesson_count: 3,
    next_cursor: cursor ? null : 'second',
  }));
  expect(await client.collectPage(page)).toEqual({ items: [1, 2], lesson_count: 3, next_cursor: null });
  expect(page).toHaveBeenLastCalledWith('second');
});
