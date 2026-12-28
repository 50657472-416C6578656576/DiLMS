import { createHash, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { field, teacher } from './fixtures';

const tunnel = 'tunnel_' + 't'.repeat(32);
const tunnelResource = 'https://api.openai.com/v1/mcp/' + tunnel;
const callback = process.env.V2_WEB_URL + '/test-callback';

async function reportOnline(page: Page) {
  const url = process.env.V2_API_ORIGIN + '/internal/v2/tunnels/status';
  const headers = { Authorization: 'Bearer ' + process.env.V2_MCP_INTERNAL_TOKEN };
  const desired = await page.request.post(url, { headers, data: {} });
  expect(desired.ok()).toBe(true);
  const state = (await desired.json()) as { desired: unknown[] };
  const revision = field(state.desired[0], 'revision', 'string');
  const beat = await page.request.post(url, { headers, data: { [revision]: 'online' } });
  expect(beat.ok()).toBe(true);
}

async function consent(page: Page, resource: string) {
  // The fake pre-registered client never contacts ChatGPT. Django tests also cover CIMD discovery.
  const verifier = randomUUID() + randomUUID();
  const client = 'dilms-chatgpt';
  const state = randomUUID();
  const params = new URLSearchParams({
    client_id: client,
    redirect_uri: callback,
    resource,
    response_type: 'code',
    state,
    scope: 'drafts lessons:read notes:read offline_access',
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  });
  const popup = await page.context().newPage();
  await popup.goto('/oauth/authorize?' + params);
  await expect(popup.getByText('test_teacher')).toBeVisible();
  await expect(popup.getByText(/личные заметки/)).toBeVisible();
  const consentResponse = popup.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().endsWith('/oauth/authorize'),
  );
  await popup.getByRole('button', { name: 'Только черновики' }).click();
  const confirmed = await consentResponse;
  expect(confirmed.request().headers().origin).toBe(process.env.V2_WEB_URL);
  expect(confirmed.status()).toBe(302);
  await popup.waitForURL((url) => url.origin + url.pathname === callback, { timeout: 5000 });
  const result = new URL(popup.url()).searchParams;
  expect(result.get('iss')).toBe('https://studio.example');
  expect(result.get('state')).toBe(state);
  await popup.close();
  const response = await page.request.post('/oauth/token', {
    form: {
      grant_type: 'authorization_code',
      client_id: client,
      redirect_uri: callback,
      code: result.get('code') ?? '',
      resource,
      code_verifier: verifier,
    },
  });
  expect(response.ok()).toBe(true);
  const body: unknown = await response.json();
  expect(field(body, 'scope', 'string')).toBe('drafts');
  const access = field(body, 'access_token', 'string');
  return () =>
    page.request.post('/api/v2/mcp/execute', {
      headers: { Authorization: 'Bearer ' + access },
      data: { name: 'get_workspace', arguments: {} },
    });
}

test('teacher sets up a personal tunnel, grants only drafts and revokes access', async ({ page }) => {
  await teacher(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('No clipboard permission')) },
    });
  });
  await page.goto('/#connections');
  const setup = page.getByRole('region', { name: 'Подключить ChatGPT' });
  const button = (name: string) => setup.getByRole('button', { name, exact: true });
  const fits = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
      page.viewportSize()?.width,
    );
  await expect(setup).toBeVisible();
  await expect(setup.getByRole('link', { name: 'Туннели OpenAI Platform' })).toBeVisible();
  await expect(setup.getByRole('link', { name: 'ключ проекта' })).toBeVisible();
  await expect(setup.getByText('рабочее пространство ChatGPT')).toBeVisible();
  await fits();
  await page.setViewportSize({ width: 360, height: 800 });
  await button('Скопировать инструкцию для ChatGPT').click();
  await expect(setup.getByText(/Скопируйте текст вручную/)).toBeVisible();
  expect(await page.evaluate(() => getSelection()?.toString())).toContain('get_workspace');
  await fits();
  await setup.getByText('Показать текст', { exact: true }).click();
  await page.setViewportSize({ width: 320, height: 720 });
  await button('Добавить туннель').press('Enter');
  const identifier = page.getByLabel('ID туннеля');
  const credential = page.getByLabel('Ключ проекта OpenAI');
  await expect(identifier).toBeFocused();
  await identifier.fill('tunnel_incomplete');
  await credential.fill('sk-' + randomUUID());
  await button('Добавить').click();
  await expect(setup.getByText(/Скопируйте полный ID туннеля/)).toBeVisible();
  await expect(credential).toHaveValue('');
  await expect(identifier).toBeFocused();
  await identifier.fill(tunnel);
  await credential.fill('sk-admin-' + randomUUID());
  await button('Добавить').click();
  await expect(setup.getByText(/Административный ключ не подходит/)).toBeVisible();
  await expect(credential).toHaveValue('');
  await expect(credential).toBeFocused();
  await fits();
  const key = 'sk-' + randomUUID();
  await credential.fill(key);
  await button('Добавить').click();
  await expect(setup.getByText('Личный', { exact: true })).toBeVisible();
  await expect(setup.getByText('Мой ChatGPT', { exact: true })).toBeVisible();
  expect(await page.content()).not.toContain(key);
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(key);
  await page.reload();
  await expect(button('Скопировать ID')).toBeVisible();
  await reportOnline(page);
  await button('Обновить статус').click();
  await expect(setup.getByText('В сети', { exact: true })).toBeVisible();
  await expect(page.getByText('Активных подключений пока нет.')).toBeVisible();
  const workspace = await consent(page, tunnelResource);
  const response = await workspace();
  expect(await response.json()).toMatchObject({ role: 'teacher', permissions: ['drafts'] });
  await button('Обновить статус').click();
  await expect(page.getByText('Через туннель ' + tunnel)).toBeVisible();
  await fits();
  const confirm = async (label: string) => {
    await button(label).click();
    await button('Подтвердить').click();
  };
  await confirm('Отключить');
  await expect(button('Включить')).toBeVisible();
  expect((await workspace()).status()).toBe(401);
  await confirm('Включить');
  await expect(button('Отключить')).toBeVisible();
  expect((await workspace()).status()).toBe(200);
  await page.setViewportSize({ width: 1280, height: 840 });
  await button('Сменить ключ').click();
  await expect(page.getByLabel('Новый ключ проекта OpenAI')).toBeFocused();
  await page.getByLabel('Новый ключ проекта OpenAI').fill('sk-' + randomUUID());
  await button('Сохранить новый ключ').click();
  await expect(setup.getByText(/Ключ заменён/)).toBeVisible();
  await fits();
  await confirm('Удалить');
  await expect(button('Скопировать ID')).toHaveCount(0);
  await expect(page.getByText('Активных подключений пока нет.')).toBeVisible();
  expect((await workspace()).status()).toBe(401);
});

test('empty demo explains the entire setup on mobile without taking real credentials', async ({
  page,
}) => {
  await teacher(page);
  await page.route('**/api/v2/tunnels', (route) =>
    route.fulfill({
      json: {
        items: [],
        server_configured: false,
        chatgpt_cimd: false,
        mcp_url: null,
        at_limit: false,
        next_cursor: null,
      },
    }),
  );
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/#connections');
  const setup = page.getByRole('region', { name: 'Подключить ChatGPT' });
  await expect(setup.getByText('Локальная демостудия', { exact: true })).toBeVisible();
  await expect(setup.getByText(/администратор/iu)).toHaveCount(0);
  await expect(setup.getByRole('link', { name: 'Туннели OpenAI Platform' })).toBeVisible();
  await setup.getByText('Пример заполнения и проверка привязки').click();
  await expect(setup.getByText('Личное пространство преподавателя')).toBeVisible();
  await setup.getByRole('button', { name: 'Пространство команды' }).press('Enter');
  await expect(setup.getByText('Пространство вашей команды из шага 1')).toBeVisible();
  await expect(setup.locator('input')).toHaveCount(0);
  await expect(setup.getByRole('link', { name: 'ключ проекта' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await setup.getByRole('button', { name: 'импортируйте JSON из чата' }).click();
  await expect(page.getByLabel('Предложение в формате JSON')).toBeFocused();
});

test('direct consent and revocation work without a tunnel or project key', async ({ page }) => {
  await teacher(page);
  await page.goto('/#connections');
  const setup = page.getByRole('region', { name: 'Подключить ChatGPT' });
  const url = 'https://studio.example/mcp';
  await expect(setup.getByText(url, { exact: true })).toBeVisible();
  await expect(setup.getByRole('button', { name: 'Скопировать URL' })).toBeVisible();
  await expect(setup.locator('input[type="password"]')).toHaveCount(0);
  const workspace = await consent(page, url);
  expect(await (await workspace()).json()).toMatchObject({ role: 'teacher', permissions: ['drafts'] });
  await setup.getByRole('button', { name: 'Обновить статус' }).click();
  const connection = page.getByRole('listitem').filter({ hasText: 'Прямое подключение' });
  await expect(connection).toHaveCount(1);
  await connection.getByRole('button', { name: 'Отозвать' }).click();
  const dialog = page.getByRole('dialog', { name: 'Подтвердите действие' });
  await expect(dialog).toContainText('Отозвать подключение');
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  await expect(connection).toHaveCount(1);
  expect((await workspace()).status()).toBe(200);
  await connection.getByRole('button', { name: 'Отозвать' }).click();
  await dialog.getByRole('button', { name: 'Подтвердить' }).click();
  await expect(connection).toHaveCount(0);
  expect((await workspace()).status()).toBe(401);
});
