import { expect, test } from '@playwright/test';

test('support cannot start a lesson from a direct link', async ({ page }) => {
  const forbidden: string[] = [];
  await page.route('**/api/v2/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === '/api/v2/health')
      return route.fulfill({ json: { database: true, events: true, status: 'ok' } });
    if (path === '/api/v2/session')
      return route.fulfill({
        json: {
          authenticated: true,
          setup_required: false,
          support_setup_required: false,
          name: 'Test',
          slogan: '',
          mascot: false,
          csrf_token: 'test',
        },
      });
    if (path === '/api/v2/me')
      return route.fulfill({
        json: {
          id: 3,
          role: 'support',
          student_id: null,
          name: 'Operator',
          timezone: 'UTC',
          version: 0,
        },
      });
    if (path === '/api/v2/tunnels')
      return route.fulfill({ json: { items: [], next_cursor: null, server_configured: false } });
    if (path === '/api/v2/admin/accounts')
      return route.fulfill({
        json: {
          items: [],
          lesson_count: 1,
          student_count: 0,
          events_backend: 'memory',
          next_cursor: null,
        },
      });
    forbidden.push(path);
    return route.fulfill({ status: 403, json: { code: 'denied', message: 'Нет доступа', details: {} } });
  });
  page.on('websocket', (socket) => {
    if (socket.url().includes('/ws/v2/')) forbidden.push('websocket');
  });
  await page.goto('/#lesson/42');
  await expect(page.getByRole('heading', { name: 'Учётные записи' })).toBeVisible();
  expect(forbidden).toEqual([]);
});

test('login restores a legacy lesson link and hides a foreign student response', async ({ page }) => {
  let active = false;
  const requests: string[] = [];
  let sockets = 0;
  await page.routeWebSocket('**/ws/v2/rooms/38', (socket) => {
    sockets++;
    return socket.close({ code: 4403, reason: 'Forbidden' });
  });
  await page.route('**/api/v2/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/v2/health')
      return route.fulfill({ json: { database: true, events: true, status: 'ok' } });
    if (path === '/api/v2/session' && request.method() === 'GET')
      return route.fulfill({
        json: {
          authenticated: active,
          setup_required: false,
          support_setup_required: false,
          name: 'Test',
          slogan: '',
          mascot: false,
          csrf_token: 'example-token',
        },
      });
    if (path === '/api/v2/session' && request.method() === 'POST') {
      expect(request.headers()['x-csrftoken']).toBe('example-token');
      active = true;
      return route.fulfill({ json: { id: 7 } });
    }
    if (path === '/api/v2/home') {
      expect(active).toBe(true);
      expect(requests[0]).toBe('/api/v2/me');
      return route.fulfill({ json: { unread: 0, notifications: [], lessons: [], homework: [] } });
    }
    requests.push(path);
    if (path === '/api/v2/me')
      return route.fulfill({
        json: {
          id: 7,
          role: 'student',
          student_id: 1,
          name: 'Pupil',
          timezone: 'UTC',
          version: 0,
          messenger_url: '',
        },
      });
    return route.fulfill({
      status: 404,
      json: { code: 'not_found', message: 'Урок недоступен', details: {} },
    });
  });
  await page.goto('/#lesson/38');
  await page.getByLabel('Логин').fill('pupil');
  await page.getByLabel('Пароль').fill('dummy');
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Урок недоступен');
  expect(requests.slice(0, 2)).toEqual(['/api/v2/me', '/api/v2/lessons/38/room']);
  await expect(page.locator('article.block')).toHaveCount(0);
  expect(sockets).toBe(0);
  await page.goto('/#invite/obsolete');
  await expect.poll(() => new URL(page.url()).hash).toBe('');
});
