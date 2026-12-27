import { randomUUID } from 'node:crypto';
import { actor, identifier, field, createLesson, requestActor } from './fixtures';
import { expect, test, request, type APIRequestContext, type Page } from '@playwright/test';

const smoke = process.env.V2_MEASURE_SMOKE === '1';
const sizes = smoke ? [3] : [30, 100];
const runs = smoke ? 1 : 3;
const count = smoke ? 20 : 500;
const warmup = 20;
const rtt = 40;
const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));
let serial = 0;

async function proxyRtt(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: rtt,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
}
async function run(
  teacher: Page,
  student: Page,
  lesson: number,
  sequence: number,
  arrivals: Map<number, number>,
) {
  const url = '/#lesson/' + lesson;
  await Promise.all([teacher.goto(url), student.goto(url)]);
  for (const tab of [teacher, student]) {
    await expect(tab.getByText('На связи', { exact: true })).toBeVisible({ timeout: 15_000 });
    expect(await tab.evaluate(() => document.visibilityState)).toBe('visible');
  }
  const input = student.locator('article.block').first().getByLabel('Ваш ответ');
  await expect(input).toBeVisible();
  const prefix = String.fromCharCode(97 + sequence);
  arrivals.clear();
  await teacher.evaluate((letter) => {
    const block = document.querySelector('article.block');
    if (!block) throw Error('Missing teacher exercise');
    let length = 0;
    const capture = () => {
      const text = block.querySelector('.answer')?.textContent?.split(' · ')[1];
      if (text?.startsWith(letter) && text.length > length) {
        length = text.length;
        const seen = length;
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const callback: unknown = Reflect.get(window, 'recordLength');
            if (typeof callback === 'function') callback(seen);
          }),
        );
      }
    };
    const observer = new MutationObserver(capture);
    observer.observe(block, { subtree: true, characterData: true, childList: true });
  }, prefix);
  const starts: number[] = [];
  for (let offset = 0; offset < warmup + count; offset += 10) {
    const base = performance.now();
    for (let i = 0; i < 10; i++) {
      await pause(Math.max(0, base + 100 * i - performance.now()));
      starts.push(performance.now());
      await input.fill(prefix.repeat(offset + i + 1));
    }
    await pause(1000);
  }
  while (!arrivals.has(starts.length) && performance.now() - (starts.at(-1) ?? 0) < 5000)
    await pause(50);
  const times = starts
    .slice(warmup)
    .map((start, index) => {
      const end = arrivals.get(warmup + index + 1);
      return end && end - start < 5000 ? Math.round(end - start) : Infinity;
    })
    .sort((a, b) => a - b);
  const p = (n: number) => times[Math.ceil((n * count) / 100) - 1] ?? Infinity;
  return {
    p50: p(50),
    p95: p(95),
    p99: p(99),
    losses: times.filter((t) => !Number.isFinite(t)).length,
    observed: arrivals.size,
  };
}

async function prepareReaders(
  post: Awaited<ReturnType<typeof actor>>,
  baseURL: string,
  readers: APIRequestContext[],
) {
  for (let n = 0; n < 10; n++) {
    const name = 'Background ' + n;
    const id = identifier(await post('students', { name, timezone: 'UTC' }));
    const invitation = await post('students/' + id + '/invitations');
    const reader = await request.newContext({ baseURL });
    readers.push(reader);
    const send = await requestActor(reader);
    const profile = await send('invitations/redeem', {
      username: 'background_' + n,
      password: randomUUID(),
      token: field(invitation, 'token', 'string'),
    });
    expect(field(profile, 'role', 'string')).toBe('student');
    expect(identifier(profile, 'student_id')).toBe(id);
  }
}

async function underLoad<T>(readers: APIRequestContext[], measure: () => Promise<T>) {
  const background = { students: readers.length, intervalMs: 5000, requests: 0, errors: 0 };
  const pending = new Set<Promise<void>>();
  async function visit(reader: APIRequestContext) {
    background.requests++;
    try {
      const response = await reader.get('/api/v2/home', { timeout: 4500, maxRedirects: 0 });
      try {
        const data: unknown = await response.json();
        // These pupils have no lessons; seeing the active room would mean a session leak.
        if (
          !response.ok() ||
          !data ||
          typeof data !== 'object' ||
          !('lessons' in data) ||
          !Array.isArray(data.lessons) ||
          data.lessons.length ||
          !('notifications' in data) ||
          !Array.isArray(data.notifications) ||
          !('unread' in data) ||
          typeof data.unread !== 'number'
        )
          background.errors++;
      } finally {
        await response.dispose();
      }
    } catch {
      background.errors++;
    }
  }
  const tick = () => {
    for (const reader of readers) {
      const job = visit(reader);
      pending.add(job);
      void job.finally(() => pending.delete(job));
    }
  };
  tick();
  const timer = setInterval(tick, background.intervalMs);
  try {
    const result = await measure();
    return { ...result, background };
  } finally {
    clearInterval(timer);
    await Promise.all(pending);
    expect.soft(background.requests).toBeGreaterThanOrEqual(10);
    expect.soft(background.errors).toBe(0);
  }
}

test('measure end-to-end draft delivery on an isolated studio', async ({ browser, page, baseURL }) => {
  const token = process.env.V2_SETUP_TOKEN;
  if (!token || !baseURL) throw Error('Use V2_WEB_URL and V2_SETUP_TOKEN for an empty test studio');
  const student = await browser.newPage({ baseURL, viewport: { width: 360, height: 800 } });
  const post = await actor(page);
  const password = randomUUID();
  await post('setup/teacher', {
    username: 'measure_teacher',
    password,
    token,
    name: 'Sample teacher',
    studio_name: 'Test',
    timezone: 'UTC',
  });
  const id = identifier(await post('students', { name: 'Sample student', timezone: 'UTC' }));
  const invitation = await post('students/' + id + '/invitations');
  const enroll = await actor(student);
  await enroll('invitations/redeem', {
    username: 'measure_student',
    password,
    token: field(invitation, 'token', 'string'),
  });
  const arrivals = new Map<number, number>();
  await page.exposeFunction('recordLength', (length: number) => {
    const received = performance.now();
    for (let n = 1; n <= length; n++) if (!arrivals.has(n)) arrivals.set(n, received);
  });
  await Promise.all([proxyRtt(page), proxyRtt(student)]);
  const readers: APIRequestContext[] = [];
  try {
    if (process.env.V2_BACKGROUND === '1') await prepareReaders(post, baseURL, readers);
    for (const size of sizes) {
      const lesson = await createLesson(post, id, size, '2037-01-0' + ++serial + 'T09:00:00+00:00');
      for (let i = 0; i < runs; i++) {
        await Promise.all([page.goto('about:blank'), student.goto('about:blank')]);
        const measure = () => run(page, student, lesson, i, arrivals);
        const stats = readers.length ? await underLoad(readers, measure) : await measure();
        console.log(
          JSON.stringify(
            { smoke, chromium: browser.version(), size, run: i + 1, rtt, warmup, count, ...stats },
            (_, v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? 'timeout' : v),
          ),
        );
        expect.soft(stats.observed).toBeGreaterThan(warmup);
        if (!smoke) expect.soft(stats.p95).toBeLessThan(1000);
      }
    }
  } finally {
    await Promise.all(readers.map((reader) => reader.dispose()));
    await student.close();
  }
});
