import { expect, test, type Page } from '@playwright/test';
import { teacher, createLesson, enroll } from './fixtures';

test.use({
  launchOptions: {
    ...(process.env.V2_CHROMIUM_PATH ? { executablePath: process.env.V2_CHROMIUM_PATH } : {}),
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      // Two isolated Chromium profiles exchange simulated streams on this host.
      '--allow-loopback-in-peer-connection',
      '--disable-features=WebRtcHideLocalIpsWithMdns',
    ],
  },
});

declare global {
  interface Window {
    callState?: () => unknown;
    syntheticDisplay?: () => string;
    delivery?: () => Promise<{
      audio: number;
      video: number;
      selected: boolean;
      relayOnly: boolean;
      relayed: boolean;
    }>;
  }
}

// Diagnostics retain only counts and enumerated states. Never emit addresses,
// credentials, signalling payloads or WebRTC session descriptions.
async function monitor(page: Page) {
  const frames: Record<string, number> = {};
  page.on('websocket', (socket) => {
    if (!socket.url().includes('/ws/v2/calls/')) return;
    const count = (direction: string, data: string | Buffer) => {
      const event: unknown = JSON.parse(String(data));
      if (!event || typeof event !== 'object') return;
      const type = 'type' in event ? event.type : 'ticket' in event ? 'ticket' : '';
      if (
        typeof type !== 'string' ||
        !['ticket', 'ping', 'pong', 'ready', 'peer', 'offer', 'answer', 'ice', 'media'].includes(type)
      )
        return;
      const key = direction + '-' + type;
      frames[key] = (frames[key] ?? 0) + 1;
    };
    socket.on('framereceived', (frame) => count('in', frame.payload));
    socket.on('framesent', (frame) => count('out', frame.payload));
    socket.on('close', () => {
      frames.closed = 1;
    });
  });
  await page.addInitScript(() => {
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(options?: RTCConfiguration) {
        super(options);
        const errors = new Set<number>();
        this.addEventListener('icecandidateerror', (event) => errors.add(event.errorCode));
        window.delivery = async () => {
          const report = await this.getStats();
          const delivery = {
            audio: 0,
            video: 0,
            selected: false,
            relayOnly: options?.iceTransportPolicy === 'relay',
            relayed: false,
            local: 0,
            remote: 0,
            pairs: 0,
            requests: 0,
            responses: 0,
          };
          report.forEach((stat) => {
            if (stat.type === 'local-candidate') delivery.local++;
            if (stat.type === 'remote-candidate') delivery.remote++;
            if (stat.type === 'inbound-rtp' && stat.kind === 'audio')
              delivery.audio += stat.packetsReceived ?? 0;
            if (stat.type === 'inbound-rtp' && stat.kind === 'video')
              delivery.video += stat.framesDecoded ?? 0;
            if (stat.type !== 'candidate-pair') return;
            delivery.pairs++;
            delivery.requests += stat.requestsSent ?? 0;
            delivery.responses += stat.responsesReceived ?? 0;
            if (stat.nominated && stat.state === 'succeeded') {
              delivery.selected = true;
              delivery.relayed = report.get(stat.localCandidateId)?.candidateType === 'relay';
            }
          });
          return delivery;
        };
        window.callState = () => ({
          errors: [...errors],
          connection: this.connectionState,
          ice: this.iceConnectionState,
          signaling: this.signalingState,
          channels: this.getTransceivers().map((channel) => ({
            direction: channel.currentDirection,
            local: channel.sender.track?.kind,
            remote: channel.receiver.track.kind,
            muted: channel.receiver.track.muted,
          })),
        });
      }
    };
  });
  return async () => ({
    frames,
    media: await page.evaluate(async () => ({
      delivery: await window.delivery?.(),
      rtc: window.callState?.(),
      videos: Array.from(document.querySelectorAll('video'), (v) => ({
        started: v.currentTime > 0,
        width: v.videoWidth,
        paused: v.paused,
        tracks:
          v.srcObject instanceof MediaStream
            ? v.srcObject.getTracks().map((t) => [t.kind, t.readyState, t.muted])
            : [],
      })),
    })),
  });
}

async function videoReady(page: Page) {
  return page.evaluate(async () => {
    const delivery = await window.delivery?.();
    if (
      !delivery ||
      !delivery.audio ||
      !delivery.video ||
      !delivery.selected ||
      (delivery.relayOnly && !delivery.relayed)
    )
      return false;
    const element = document.querySelector('video');
    const stream = element?.srcObject;
    return (
      !!element &&
      stream instanceof MediaStream &&
      element.videoWidth > 0 &&
      element.currentTime > 0 &&
      ['audio', 'video'].every((kind) =>
        stream
          .getTracks()
          .some((track) => track.kind === kind && track.readyState === 'live' && !track.muted),
      )
    );
  });
}

// The test page never invokes the native screen picker. A moving rectangle
// produces a 2:1 encoded stream, distinguishable from Chromium's fake camera.
async function installSyntheticDisplay(page: Page) {
  await page.addInitScript(() => {
    let track: MediaStreamTrack | undefined;
    const capture = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 240;
      const draw = canvas.getContext('2d');
      if (!draw) throw Error('Missing canvas context');
      const stream = canvas.captureStream(15);
      track = stream.getVideoTracks()[0];
      let offset = 0;
      const handle = setInterval(() => {
        if (!stream.active) {
          clearInterval(handle);
          return;
        }
        draw.fillStyle = '#175b49';
        draw.fillRect(0, 0, 480, 240);
        draw.fillStyle = '#f3bf52';
        draw.fillRect(offset, 80, 40, 80);
        offset = (offset + 8) % 440;
      }, 66);
      return stream;
    };
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { value: capture });
    window.syntheticDisplay = () =>
      navigator.mediaDevices.getDisplayMedia === capture ? (track?.readyState ?? 'ready') : 'missing';
  });
}

async function shareScreen(instructor: Page, pupil: Page) {
  const ratio = () =>
    pupil
      .locator('.videos video')
      .first()
      .evaluate((v: HTMLVideoElement) => v.videoWidth / (v.videoHeight || 1));
  const camera = await ratio();
  expect(camera).not.toBeCloseTo(2, 1);
  expect(await instructor.evaluate(() => window.syntheticDisplay?.())).toBe('ready');
  await instructor.getByRole('button', { name: 'Показать экран', exact: true }).click();
  await expect(pupil.getByText('Собеседник показывает экран', { exact: true })).toBeVisible();
  expect(await instructor.evaluate(() => window.syntheticDisplay?.())).toBe('live');
  await expect.poll(ratio, { timeout: 10_000 }).toBeCloseTo(2, 1);
  await instructor.getByRole('button', { name: 'Остановить показ', exact: true }).click();
  await expect.poll(ratio, { timeout: 10_000 }).toBeCloseTo(camera, 1);
  expect(await instructor.evaluate(() => window.syntheticDisplay?.())).toBe('ended');
  await expect(pupil.getByText('Собеседник показывает экран', { exact: true })).toHaveCount(0);
  await expect.poll(() => videoReady(pupil)).toBe(true);
}

async function saveWithoutCall(instructor: Page, pupil: Page) {
  for (const name of ['Камера', 'Микрофон']) await pupil.getByLabel(name, { exact: true }).uncheck();
  await pupil.route(
    '**/calls/join',
    (route) =>
      route.fulfill({
        status: 503,
        json: { code: 'calls.offline', message: 'Звонок временно недоступен', details: {} },
      }),
    { times: 1 },
  );
  await pupil.getByRole('button', { name: 'Войти в звонок' }).click();
  await expect(pupil.getByRole('alert')).toHaveText('Звонок временно недоступен');
  const write = pupil.waitForResponse(
    (response) => response.request().method() === 'PUT' && response.url().endsWith('/draft'),
  );
  await pupil.getByLabel('Ваш ответ').first().fill('still-learning');
  expect((await write).status()).toBe(200);
  await expect(
    pupil.locator('article.block').first().getByRole('status').filter({ hasText: 'Сохранено' }),
  ).toBeVisible();
  await expect(instructor.getByText('Текущий ответ · still-learning', { exact: true })).toBeVisible();
  for (const name of ['Камера', 'Микрофон']) await pupil.getByLabel(name, { exact: true }).check();
}

test('two WebRTC participants exchange simulated media and deny a third seat', async ({
  page,
  browser,
  baseURL,
}) => {
  const post = await teacher(page);
  const context = baseURL ? { baseURL } : {};
  const student = await browser.newPage(context);
  const id = await enroll(post, student);
  const lesson = await createLesson(post, id, 5, '2038-02-21T11:00:00+03:00');
  await installSyntheticDisplay(page);
  const views = await Promise.all([monitor(page), monitor(student)]);
  const url = '/#lesson/' + lesson;
  await Promise.all([page.goto(url), student.goto(url)]);
  await page.getByRole('button', { name: 'Запустить таймер' }).click();
  await expect(page.getByRole('timer')).toContainText('Прошло 00:01');
  await page.getByRole('button', { name: 'Приостановить таймер' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Продолжить таймер' })).toBeVisible();
  await page.getByRole('button', { name: 'Сбросить таймер' }).click();
  await expect(page.getByRole('timer')).toContainText('Прошло 00:00');
  await expect(student.getByRole('timer')).toHaveCount(0);
  await page.getByRole('button', { name: 'Открыть класс', exact: true }).click();
  await page.getByRole('button', { name: 'Войти в звонок' }).click();
  await expect(page.getByText('Ждём собеседника')).toBeVisible();
  await saveWithoutCall(page, student);
  await student.getByRole('button', { name: 'Войти в звонок' }).click();
  try {
    await expect
      .poll(() => Promise.all([videoReady(page), videoReady(student)]), { timeout: 15_000 })
      .toEqual([true, true]);
    const original = student.url();
    await student.setViewportSize({ width: 360, height: 560 });
    const bell = student.getByRole('button', { name: 'Уведомления' });
    await bell.click();
    await expect(student.getByRole('dialog', { name: 'Уведомления' })).toBeVisible();
    await student.keyboard.press('Escape');
    await expect(bell).toBeFocused();
    await expect(student).toHaveURL(original);
    const lastBlock = student.locator('article.block').last();
    const quick = student.getByRole('group', { name: 'Управление звонком' });
    await lastBlock.scrollIntoViewIfNeeded();
    await expect(quick).toBeVisible();
    const scrollPosition = () =>
      lastBlock.evaluate((block) => ({
        scrollY: window.scrollY,
        block: block.id,
        top: block.getBoundingClientRect().top,
      }));
    const position = await scrollPosition();
    expect(position.scrollY).toBeGreaterThan(0);
    await expect(lastBlock).toBeInViewport();
    // Keep verification visible for several frames, as when returning from another tab.
    await student.route(
      '**/api/v2/session',
      async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 350));
        await route.continue();
      },
      { times: 1 },
    );
    const refreshed = student.waitForResponse('**/lessons/' + lesson + '/room');
    await student.evaluate(() => window.dispatchEvent(new Event('online')));
    const shield = student.getByRole('dialog', { name: 'Проверка сеанса' });
    await expect(shield).toBeVisible();
    await expect(shield).toHaveCount(0);
    const response = await refreshed;
    expect(response.ok()).toBe(true);
    await response.finished();
    // Check the reading position after the refreshed room has had a chance to lay out.
    await student.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(bell).toBeFocused();
    expect(await scrollPosition()).toEqual(position);
    await quick.getByRole('button', { name: 'Выключить микрофон в звонке' }).click();
    await expect(page.getByText('Микрофон собеседника выключен')).toBeVisible();
    await quick.getByRole('button', { name: 'Включить микрофон в звонке' }).click();
    await expect(page.getByText('Микрофон собеседника выключен')).toBeHidden();
    await quick.getByRole('button', { name: 'К звонку' }).click();
    await expect(student.getByLabel('Микрофон', { exact: true })).toBeInViewport();
    await expect(quick).toBeHidden();
    const opened = page.waitForEvent('popup');
    await page.getByRole('link', { name: 'Предпросмотр' }).click();
    const preview = await opened;
    await expect(preview.locator('article.block')).toHaveCount(5);
    await preview.close();
    await expect.poll(() => Promise.all([videoReady(page), videoReady(student)])).toEqual([true, true]);
    await student.getByRole('button', { name: 'Чат', exact: true }).click();
    await student.getByRole('textbox', { name: 'Сообщение', exact: true }).fill('Keep this draft');
    await student.getByRole('link', { name: '← Уроки' }).click();
    const leave = student.getByRole('dialog', { name: 'Подтвердите действие' });
    await expect(leave).toContainText('Покинуть урок');
    // Keep the dialog up through two keep-alives. A native confirm stalls the signalling loop.
    const pongs = async () => (await views[1]!()).frames['out-pong'] ?? 0;
    const before = await pongs();
    await expect.poll(pongs, { timeout: 25000 }).toBeGreaterThanOrEqual(before + 2);
    await leave.getByRole('button', { name: 'Отмена' }).click();
    await expect(student).toHaveURL(original);
    await expect(student.getByRole('textbox', { name: 'Сообщение', exact: true })).toHaveValue(
      'Keep this draft',
    );
    await expect.poll(() => videoReady(student)).toBe(true);
    await shareScreen(page, student);
  } catch (error) {
    const diagnostics = await Promise.all(views.map((view) => view()));
    console.log(JSON.stringify({ teacher: diagnostics[0], student: diagnostics[1] }));
    throw error;
  }
  const extra = await browser.newPage({
    ...context,
    storageState: await student.context().storageState(),
  });
  await extra.goto(url);
  const refused = extra.waitForResponse((response) => response.url().endsWith('/calls/join'));
  await extra.getByRole('button', { name: 'Войти в звонок' }).click();
  expect((await refused).status()).toBe(409);
  await expect(extra.getByRole('alert')).toContainText('Сначала выйдите из звонка на другом устройстве');
  await extra.close();
  const other = await browser.newPage(context);
  await enroll(post, other);
  const denied = other.waitForResponse((response) =>
    response.url().endsWith('/lessons/' + lesson + '/room'),
  );
  await other.goto(url);
  expect([403, 404]).toContain((await denied).status());
  await expect(other.getByRole('button', { name: 'Войти в звонок' })).toHaveCount(0);
  await other.close();
  await student.getByLabel('Микрофон', { exact: true }).uncheck();
  await expect(page.getByText('Микрофон собеседника выключен')).toBeVisible();
  const end = page.getByRole('button', { name: 'Закрыть класс' });
  await end.click();
  const confirm = page.getByRole('dialog', { name: 'Подтвердите действие' });
  await expect(confirm).toContainText('Звонок прервётся');
  await confirm.getByRole('button', { name: 'Отмена' }).click();
  await expect.poll(() => videoReady(student)).toBe(true);
  await end.click();
  await confirm.getByRole('button', { name: 'Подтвердить' }).click();
  for (const tab of [page, student]) {
    await expect(tab.getByText('Класс закрыт')).toBeVisible();
    await expect(tab.locator('.videos video')).toHaveCount(0);
    await expect
      .poll(() =>
        tab.evaluate(async () =>
          (await navigator.locks.query()).held?.some((lock) => lock.name === 'dilms-media'),
        ),
      )
      .toBe(false);
  }
  await student.close();
});

test('cancelling browser Back in a lesson preserves the preceding page and the chat draft', async ({
  page,
  browser,
  baseURL,
}) => {
  const post = await teacher(page);
  const pupil = await browser.newPage({
    ...(baseURL ? { baseURL } : {}),
    viewport: { width: 360, height: 720 },
  });
  const id = await enroll(post, pupil);
  const lesson = await createLesson(post, id, 1, '2038-05-10T11:00:00+03:00');
  const url = '/#lesson/' + lesson;
  await page.goto(url);
  await page.getByRole('button', { name: 'Открыть класс', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Закрыть класс' })).toBeVisible();
  await pupil.goto('/#bookmarks');
  await expect(pupil.getByRole('heading', { name: 'На потом', exact: true }).first()).toBeVisible();
  await pupil.goto(url);
  await expect(pupil.getByRole('link', { name: '← На потом' })).toHaveAttribute('href', '#bookmarks');
  await pupil.getByRole('button', { name: 'Чат', exact: true }).click();
  const field = pupil.getByRole('textbox', { name: 'Сообщение', exact: true });
  await field.fill('Stay here');
  const guard = pupil.getByRole('dialog', { name: 'Подтвердите действие' });
  await pupil.goBack();
  await guard.getByRole('button', { name: 'Отмена' }).click();
  await expect(pupil).toHaveURL(new RegExp('#lesson/' + lesson + '$'));
  await expect(field).toHaveValue('Stay here');
  await pupil.goBack();
  await guard.getByRole('button', { name: 'Подтвердить' }).click();
  await expect(pupil).toHaveURL(/#bookmarks$/);
  await expect(pupil.getByRole('heading', { name: 'На потом', exact: true }).first()).toBeVisible();
  await pupil.close();
});
