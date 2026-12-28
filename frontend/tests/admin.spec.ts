import { expect, test, type Page } from '@playwright/test';

async function openPanel(page: Page, setup = false) {
  const state = {
    health: 'ok',
    access: true,
    sessions: 2,
    loseResponse: false,
    failReadAfterRevoke: false,
    revoked: [] as string[],
    unexpected: [] as string[],
  };
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.slice('/api/v2/'.length);
    if (path === 'health') {
      if (state.health === 'offline') return route.abort();
      const down = state.health === 'unavailable';
      return route.fulfill({
        status: down ? 503 : 200,
        json: { status: state.health, database: !down, events: state.health !== 'degraded' },
      });
    }
    if (path === 'session')
      return route.fulfill({
        json: {
          authenticated: true,
          setup_required: setup,
          support_setup_required: false,
          name: 'Демонстрационная студия',
          slogan: '',
          mascot: true,
          csrf_token: 'test-csrf',
        },
      });
    if (path === 'me')
      return route.fulfill({
        json: { id: 3, role: 'support', student_id: null, name: 'admin', timezone: 'UTC', version: 0 },
      });
    if (setup && path === 'admin/teacher-invitations' && request.method() === 'POST') {
      return route.fulfill({
        status: 201,
        json: { token: 'example-once', expires_at: '2027-01-03T02:25:00Z' },
      });
    }
    if (path === 'admin/accounts') {
      if (state.failReadAfterRevoke && !state.sessions) return route.fulfill({ status: 503, json: {} });
      if (!state.access)
        return route.fulfill({
          status: 403,
          json: { code: 'denied', message: 'Нет доступа', details: {} },
        });
      const next = url.searchParams.has('cursor');
      return route.fulfill({
        json: {
          items: next
            ? [
                {
                  id: 2,
                  username: 'archive',
                  role: 'disabled',
                  active: true,
                  last_login: null,
                  session_count: 0,
                },
                {
                  id: 3,
                  username: 'admin',
                  role: 'support',
                  active: true,
                  last_login: null,
                  session_count: 1,
                },
              ]
            : [
                {
                  id: 1,
                  username: 'teacher',
                  role: 'teacher',
                  active: true,
                  last_login: '2026-03-01T22:35:00Z',
                  session_count: state.sessions,
                },
              ],
          next_cursor: next ? null : 'next',
          lesson_count: 17,
          student_count: 5,
          events_backend: 'redis',
        },
      });
    }
    if (path === 'admin/accounts/1/revocations' && request.method() === 'POST') {
      state.revoked.push(request.headers()['x-csrftoken'] ?? '');
      if (state.loseResponse) {
        state.sessions = 0;
        return route.abort();
      }
      if (state.revoked.length === 1 && !state.failReadAfterRevoke)
        return route.fulfill({
          status: 503,
          json: { code: 'unavailable', message: 'Сервис временно недоступен.', details: {} },
        });
      state.sessions = 0;
      return route.fulfill({ status: 204 });
    }
    if (path === 'me/password' && request.method() === 'POST') return route.fulfill({ status: 204 });
    if (path === 'tunnels')
      return route.fulfill({ json: { items: [], next_cursor: null, server_configured: true } });
    if (['connections', 'drafts'].includes(path))
      return route.fulfill({ json: { items: [], next_cursor: null } });
    state.unexpected.push(path);
    return route.fulfill({ status: 403, json: {} });
  });
  await page.goto('/');
  await expect(page.getByText('teacher', { exact: true })).toBeVisible();
  return state;
}

test.use({ timezoneId: 'Asia/Shanghai' });

test('overview distinguishes unavailable checks from the last successful response', async ({ page }) => {
  const state = await openPanel(page);
  const summary = page.getByLabel('Состояние студии');
  const refresh = page.getByRole('button', { name: 'Обновить всё', exact: true });
  await expect(summary).toContainText('Подключена');
  await expect(summary).toContainText('Redis');
  await expect(summary).toContainText('Ученики5');
  await expect(summary).toContainText('Занятия17');
  state.health = 'degraded';
  await refresh.click();
  await expect(page.getByRole('alert')).toContainText('с задержкой');
  await expect(summary).not.toContainText('На связи');
  state.health = 'unavailable';
  await refresh.click();
  await expect(page.getByRole('alert')).toContainText('временно недоступна');
  await expect(summary).not.toContainText('Подключена');
  await expect(summary).toContainText('На связи');
  state.health = 'offline';
  await refresh.click();
  await expect(page.getByRole('alert')).toContainText('Не удалось проверить');
  await expect(summary.getByText('Нет данных')).toHaveCount(2);
  state.health = 'ok';
  state.access = false;
  await refresh.click();
  await expect(summary).toContainText('Подключена');
  await expect(page.getByText('teacher', { exact: true })).toHaveCount(0);
  await expect(summary).not.toContainText('17');
  expect(state.unexpected).toEqual([]);
});

test('revocation targets one login, supports keyboard cancellation and reports the result', async ({
  page,
}) => {
  const state = await openPanel(page);
  const accounts = page.getByRole('region', { name: 'Учётные записи' });
  await expect(accounts.getByRole('listitem')).toHaveCount(3);
  await expect(accounts.getByText('02.03.2026, 06:35')).toBeVisible();
  await expect(accounts.getByText('Доступ закрыт')).toBeVisible();
  await expect(accounts.getByText('Доступ открыт', { exact: true })).toHaveCount(2);
  await expect(accounts.getByText('Вы', { exact: true })).toBeVisible();
  await expect(accounts.getByRole('button')).toHaveCount(1);
  const sessionsOnly = accounts.getByLabel('Только с сеансами');
  await sessionsOnly.check();
  await expect(accounts.getByRole('listitem')).toHaveCount(2);
  await sessionsOnly.uncheck();
  await expect(accounts.getByRole('listitem')).toHaveCount(3);
  const action = accounts.getByRole('button', { name: 'Завершить сеансы пользователя teacher' });
  const dialog = page.getByRole('dialog', { name: /teacher/ });
  await action.focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Отмена' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(action).toBeFocused();
  expect(state.revoked).toEqual([]);
  await action.click();
  const confirm = dialog.getByRole('button', { name: 'Завершить все сеансы' });
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(accounts.getByRole('alert')).toContainText('Сервер не подтвердил');
  await action.click();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(accounts.getByRole('status')).toContainText('«teacher» завершены');
  await expect(action).toHaveCount(0);
  expect(state.revoked).toEqual(['test-csrf', 'test-csrf']);
  const refresh = page.getByRole('button', { name: 'Обновить всё', exact: true });
  state.access = false;
  await refresh.click();
  await expect(accounts.getByRole('alert')).toBeVisible();
  await expect(accounts).not.toContainText('teacher');
  state.access = true;
  await refresh.click();
  await expect(accounts.getByText('teacher', { exact: true })).toBeVisible();
  await expect(accounts.getByRole('status')).toHaveCount(0);
  expect(state.unexpected).toEqual([]);
});

test('mobile support separates tunnel setup, own tokens, drafts and password', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const state = await openPanel(page);
  const link = (name: string) => page.getByRole('link', { name, exact: true });
  const fits = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await fits();
  await expect(page.getByLabel('Ключ проекта OpenAI')).toHaveCount(0);
  await page.getByRole('button', { name: 'Добавить туннель' }).click();
  await expect(page.getByLabel('Ключ проекта OpenAI')).toBeVisible();
  await fits();
  await page.getByRole('button', { name: 'Отмена' }).click();
  await link('Подключения MCP').click();
  await expect(page.getByText('Активных подключений пока нет.')).toBeVisible();
  await expect(page.getByText('Импортировать из чата')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Туннели OpenAI' })).toHaveCount(0);
  await fits();
  await link('Материалы из чата').click();
  await expect(page.getByText('Импортировать из чата')).toBeVisible();
  await fits();
  const url = page.url();
  await page.getByRole('button', { name: 'Сменить пароль' }).click();
  await page.getByLabel('Текущий пароль').fill('only-for-mocked-form');
  await page.getByLabel('Новый пароль', { exact: true }).fill('only-for-mocked-new-form');
  await page.getByLabel('Повторите новый пароль').fill('only-for-mocked-new-form');
  await page.getByRole('button', { name: 'Сохранить пароль' }).click();
  await expect(page.getByText(/Пароль изменён/)).toBeVisible();
  await expect(page).toHaveURL(url);
  await expect(page.getByText('Импортировать из чата')).toBeVisible();
  expect(state.unexpected).toEqual([]);
});

test('teacher invitation remains usable without clipboard permission and warns on reissue', async ({
  page,
}) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  const state = await openPanel(page, true);
  const invitation = page.getByRole('dialog', { name: 'Приглашение преподавателя' });
  await page.getByRole('button', { name: 'Пригласить преподавателя' }).click();
  await expect(invitation).toContainText('отменит предыдущий');
  await invitation.getByRole('button', { name: 'Создать код' }).click();
  await page.getByRole('button', { name: 'Скопировать', exact: true }).click();
  const code = page.getByLabel('Скопируйте код вручную');
  await expect(code).toHaveValue('example-once');
  await page.getByRole('button', { name: 'Скрыть', exact: true }).click();
  await expect(code).toHaveCount(0);
  for (const name of ['Перевыпустить код', 'Пригласить преподавателя']) {
    if (name === 'Пригласить преподавателя') await page.reload();
    await page.getByRole('button', { name }).click();
    await expect(invitation).toContainText('отменит предыдущий');
    await invitation.getByRole('button', { name: 'Закрыть' }).click();
  }
  await expect(page.getByText('Одноразовый код', { exact: true })).toHaveCount(0);
  expect(state.unexpected).toEqual([]);
});

test('lost revocation response rechecks sessions and prevents repeating the command from a stale dialog', async ({
  page,
}) => {
  const state = await openPanel(page);
  state.loseResponse = true;
  const accounts = page.getByRole('region', { name: 'Учётные записи' });
  const action = accounts.getByRole('button', { name: 'Завершить сеансы пользователя teacher' });
  await action.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Завершить все сеансы' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(accounts.getByRole('alert')).toContainText('Сервер не подтвердил');
  await expect(action).toHaveCount(0);
  expect(state.revoked).toEqual(['test-csrf']);
  expect(state.unexpected).toEqual([]);
});

test('a failed refresh after a successful revocation keeps a neutral confirmation', async ({ page }) => {
  const state = await openPanel(page);
  state.failReadAfterRevoke = true;
  const accounts = page.getByRole('region', { name: 'Учётные записи' });
  await accounts.getByRole('button', { name: 'Завершить сеансы пользователя teacher' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Завершить все сеансы' }).click();
  await expect(accounts.getByRole('status')).toContainText('Завершение сеансов подтверждено');
  await expect(accounts).not.toContainText('teacher');
  state.failReadAfterRevoke = false;
  await page.getByRole('button', { name: 'Обновить всё', exact: true }).click();
  await expect(accounts.getByRole('status')).toContainText('«teacher» завершены');
  expect(state.revoked).toEqual(['test-csrf']);
});

test('the original support panda keeps its footprint on hover and during the wave', async ({ page }) => {
  const state = await openPanel(page);
  const panda = page.getByRole('button', { name: 'Помахать панде' });
  await expect(panda).toHaveAttribute('data-role', 'admin');
  for (const width of [1440, 1290, 1024, 360, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.mouse.move(0, 0);
    await expect(panda).toBeVisible();
    const box = await panda.boundingBox();
    expect(box?.width).toBe(width >= 1290 ? 76 : 44);
    await panda.hover();
    expect(await panda.boundingBox()).toEqual(box);
    await panda.click();
    await expect(panda).toHaveAttribute('data-action', 'wave');
    expect(await panda.boundingBox()).toEqual(box);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  expect(state.unexpected).toEqual([]);
});
