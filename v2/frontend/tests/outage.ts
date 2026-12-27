import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { lstatSync, mkdtempSync, rmdirSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { expect, test as base, type APIRequestContext, type Page } from '@playwright/test';
import { teacher, enroll, createLesson } from './fixtures';

function unused(path: string) {
  if (lstatSync(path, { throwIfNoEntry: false }))
    throw Error('The Redis test socket path must be unused');
}
async function readiness(request: APIRequestContext, events: boolean) {
  const response = await request.get('/api/v2/health', { timeout: 3000 });
  try {
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({
      database: true,
      events,
      status: events ? 'ok' : 'degraded',
    });
  } finally {
    await response.dispose();
  }
}

// This fixture never connects to Redis itself. The application probes its own
// channel layer. Shutdown uses only the ChildProcess returned by this spawn.
class LocalBroker {
  private child: ChildProcess | undefined;
  private closed: Promise<void> | undefined;
  constructor(
    private binary: string,
    private socket: string,
    private folder: string,
    private request: APIRequestContext,
  ) {}
  private interrupt = () => {
    this.child?.kill('SIGTERM');
  };
  async start() {
    if (this.child) throw Error('Test broker is already running');
    unused(this.socket);
    const child = spawn(
      this.binary,
      [
        '--port',
        '0',
        '--unixsocket',
        this.socket,
        '--unixsocketperm',
        '700',
        '--save',
        '',
        '--appendonly',
        'no',
        '--daemonize',
        'no',
      ],
      { cwd: this.folder, stdio: ['ignore', 'inherit', 'inherit'] },
    );
    this.child = child;
    this.closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
    process.once('exit', this.interrupt);
    await once(child, 'spawn');
    await expect(async () => {
      expect(child.exitCode).toBeNull();
      expect(lstatSync(this.socket).isSocket()).toBe(true);
      await readiness(this.request, true);
    }).toPass({ timeout: 10_000, intervals: [100, 200, 500] });
  }
  async stop() {
    const child = this.child;
    if (!child) return;
    const force = setTimeout(() => child.kill('SIGKILL'), 5000);
    try {
      child.kill('SIGTERM');
      await this.closed;
    } finally {
      clearTimeout(force);
      process.off('exit', this.interrupt);
      this.child = undefined;
    }
    unused(this.socket);
    expect(child.exitCode).toBe(0);
  }
}

const test = base.extend<{ broker: LocalBroker }>({
  broker: async ({ request, baseURL }, use) => {
    const binary = process.env.V2_OUTAGE_REDIS;
    const socket = process.env.V2_OUTAGE_SOCKET;
    if (!binary || !isAbsolute(binary) || !socket || !isAbsolute(socket))
      throw Error('Use V2_OUTAGE_REDIS and V2_OUTAGE_SOCKET with absolute paths');
    if (
      !baseURL ||
      !process.env.V2_SETUP_TOKEN ||
      !['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseURL).hostname)
    )
      throw Error('An isolated local studio is required');
    if (process.env.V2_REDIS_URL && process.env.V2_REDIS_URL !== 'unix://' + socket)
      throw Error('The studio must use the dedicated outage socket');
    unused(socket);
    await readiness(request, false);
    const directory = mkdtempSync(join(dirname(socket), 'broker-'));
    const server = new LocalBroker(binary, socket, directory, request);
    try {
      await server.start();
      await use(server);
    } finally {
      await server.stop();
      rmdirSync(directory);
    }
  },
});

type Events = { ready: number; closed: number; forwarded: number; dropped: number; armed: boolean };
declare global {
  interface Window {
    roomEvents: Events;
  }
}
async function observe(page: Page, lesson: number) {
  await page.addInitScript((path) => {
    const count: Events = { ready: 0, closed: 0, forwarded: 0, dropped: 0, armed: false };
    window.roomEvents = count;
    // Keep the native handshake, socket and reconnect logic intact. Only the
    // first changed frame after arming is hidden from the app's onmessage.
    window.WebSocket = class extends WebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (new URL(this.url).pathname !== path) return;
        this.addEventListener('close', () => count.closed++);
        this.addEventListener('message', (event) => {
          const frame: unknown = JSON.parse(event.data);
          if (!frame || typeof frame !== 'object' || !('type' in frame)) return;
          if (frame.type === 'ready') count.ready++;
          if (frame.type !== 'changed') return;
          if (count.armed) {
            count.armed = false;
            count.dropped++;
            event.stopImmediatePropagation();
          } else count.forwarded++;
        });
      }
    };
  }, '/ws/v2/rooms/' + lesson);
}

const events = (page: Page) => page.evaluate(() => window.roomEvents);
async function connected(page: Page, previous = 0) {
  await expect(page.getByText('На связи', { exact: true })).toBeVisible({ timeout: 45_000 });
  expect((await events(page)).ready).toBeGreaterThan(previous);
}
function containsAnswer(data: unknown, value: string) {
  if (!data || typeof data !== 'object' || !('blocks' in data) || !Array.isArray(data.blocks))
    return false;
  const block: unknown = data.blocks[0];
  if (!block || typeof block !== 'object' || !('assignment' in block)) return false;
  const work = block.assignment;
  if (!work || typeof work !== 'object' || !('draft' in work)) return false;
  const draft = work.draft;
  return !!draft && typeof draft === 'object' && 'value' in draft && draft.value === value;
}

async function draft(instructor: Page, pupil: Page, lesson: number, value: string, timeout: number) {
  const input = pupil.getByLabel('Ваш ответ');
  const start = performance.now();
  const [write] = await Promise.all([
    pupil.waitForResponse(
      (response) => response.request().method() === 'PUT' && response.url().endsWith('/draft'),
      { timeout },
    ),
    instructor.waitForResponse(
      async (response) => {
        if (
          !response.ok() ||
          response.request().method() !== 'GET' ||
          !response.url().endsWith('/lessons/' + lesson + '/room')
        )
          return false;
        return containsAnswer(await response.json(), value);
      },
      { timeout },
    ),
    input.fill(value),
  ]);
  expect(write.status()).toBe(200);
  await expect(pupil.getByRole('status').filter({ hasText: 'Сохранено' })).toBeVisible();
  await expect(instructor.getByText('Текущий ответ · ' + value, { exact: true })).toBeVisible();
  return Math.round(performance.now() - start);
}

test('recovers a lost room notification and keeps drafts available across a Redis restart', async ({
  page,
  browser,
  broker,
  request,
  baseURL,
}) => {
  const post = await teacher(page);
  const pupil = await browser.newPage({
    ...(baseURL ? { baseURL } : {}),
    viewport: { width: 360, height: 800 },
  });
  const id = await enroll(post, pupil);
  const lesson = await createLesson(post, id, 1, '2038-03-20T11:00:00+03:00');
  const participants = [page, pupil];
  await Promise.all(
    participants.map(async (tab) => {
      await observe(tab, lesson);
      await tab.goto('/#lesson/' + lesson);
      await connected(tab);
    }),
  );
  const baselineMs = await draft(page, pupil, lesson, 'baseline', 5000);
  const before = await events(page);
  expect(before.forwarded).toBeGreaterThan(0);
  await page.evaluate(() => {
    window.roomEvents.armed = true;
  });
  const missedRecoveryMs = await draft(page, pupil, lesson, 'lost-notification', 28_000);
  const missed = await events(page);
  expect(missed).toEqual({ ...before, dropped: 1 });
  expect(missedRecoveryMs).toBeGreaterThan(15_000);
  const readyCounts = await Promise.all(participants.map(events));
  await broker.stop();
  await readiness(request, false);
  for (const [index, tab] of participants.entries()) {
    await expect(tab.getByText('Сверяем по сети', { exact: true })).toBeVisible({ timeout: 20_000 });
    expect((await events(tab)).closed).toBeGreaterThan(readyCounts[index]?.closed ?? 0);
  }
  const offlineBefore = await events(page);
  const httpOnlyMs = await draft(page, pupil, lesson, 'stored-without-redis', 8000);
  const offline = await events(page);
  expect(offline.ready).toBe(offlineBefore.ready);
  expect(offline.forwarded).toBe(offlineBefore.forwarded);
  await readiness(request, false);
  const started = performance.now();
  await broker.start();
  await Promise.all(participants.map((tab, index) => connected(tab, readyCounts[index]?.ready)));
  const reconnectMs = Math.round(performance.now() - started);
  const restored = await events(page);
  const restoredMs = await draft(page, pupil, lesson, 'after-reconnect', 5000);
  const final = await events(page);
  expect(final.ready).toBe(restored.ready);
  expect(final.closed).toBe(restored.closed);
  expect(final.forwarded).toBeGreaterThan(restored.forwarded);
  expect(final.dropped).toBe(1);
  console.log(
    JSON.stringify({
      baselineMs,
      dropped: final.dropped,
      missedRecoveryMs,
      httpOnlyMs,
      reconnectMs,
      restoredMs,
    }),
  );
  await pupil.close();
  await page.close();
});
