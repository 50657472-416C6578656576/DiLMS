import { randomUUID } from 'node:crypto';
import type { APIRequestContext, Page } from '@playwright/test';

export function field<T extends 'number' | 'string'>(
  row: unknown,
  key: string,
  kind: T,
): T extends 'number' ? number : string;
export function field(row: unknown, key: string, kind: string) {
  const value: unknown = row && typeof row === 'object' ? Reflect.get(row, key) : null;
  if (typeof value === 'number' && kind === 'number') return value;
  if (typeof value === 'string' && kind === 'string') return value;
  throw Error('Unexpected response field ' + key);
}
export const identifier = (row: unknown, key = 'id') => field(row, key, 'number');
export function actor(page: Page) {
  return requestActor(page.context().request);
}
export async function requestActor(request: APIRequestContext) {
  const get = async () => {
    const result = await request.get('/api/v2/session');
    if (!result.ok()) throw Error('Cannot start a test session');
    return field(await result.json(), 'csrf_token', 'string');
  };
  let csrf = await get();
  return async (path: string, data?: unknown) => {
    const response = await request.post('/api/v2/' + path, {
      headers: { 'X-CSRFToken': csrf, 'Idempotency-Key': randomUUID() },
      ...(data ? { data } : {}),
    });
    if (!response.ok()) throw Error('Fixture endpoint ' + path + ' returned ' + response.status());
    if (path === 'session' || path === 'setup/teacher' || path === 'invitations/redeem')
      csrf = await get();
    const result: unknown = await response.json();
    return result;
  };
}
export async function createLesson(
  post: Awaited<ReturnType<typeof actor>>,
  student_id: number,
  size: number,
  start: string,
) {
  const row = await post('lessons', {
    student_id,
    title: 'Synthetic classroom',
    duration: 60,
    start,
  });
  const lesson_id = identifier(row);
  const lesson_version = identifier(row, 'version');
  const material = identifier(row, 'material_id');
  const context = { lesson_id, lesson_version };
  let version = 0;
  const visible_blocks = [];
  for (let n = 0; n < size; n++) {
    const block = await post('materials/' + material + '/blocks', {
      ...context,
      expected_version: version,
      visible: true,
      kind: 'gap',
      prompt: 'Question ' + n + ' ___',
      answer_key: ['word'],
    });
    visible_blocks.push({
      id: identifier(block),
      version: identifier(block, 'version'),
      revision_id: identifier(block, 'revision_id'),
    });
    version = identifier(block, 'material_version');
  }
  await post('materials/' + material + '/publications', {
    ...context,
    visible_blocks,
    published: true,
    expected_version: version,
  });
  return lesson_id;
}

// Each test creates its own pupil and can run alone against an empty studio.
export async function teacher(page: Page) {
  const token = process.env.V2_SETUP_TOKEN;
  if (!token) throw Error('Use an isolated test studio with V2_SETUP_TOKEN');
  const session: unknown = await (await page.request.get('/api/v2/session')).json();
  const post = await actor(page);
  const credentials = { username: 'test_teacher', password: 'Only-for-testing-28!' };
  if (session && typeof session === 'object' && 'setup_required' in session && session.setup_required) {
    await post('setup/teacher', {
      ...credentials,
      token,
      studio_name: 'Test',
      name: 'Teacher',
      timezone: 'Europe/Moscow',
    });
  } else await post('session', credentials);
  return post;
}

export async function enroll(post: Awaited<ReturnType<typeof actor>>, page: Page) {
  const name = 'Pupil' + randomUUID().slice(0, 8);
  const id = identifier(await post('students', { name, timezone: 'UTC' }));
  const invitation = await post('students/' + id + '/invitations');
  const send = await actor(page);
  await send('invitations/redeem', {
    token: field(invitation, 'token', 'string'),
    username: name,
    password: randomUUID(),
  });
  return id;
}
