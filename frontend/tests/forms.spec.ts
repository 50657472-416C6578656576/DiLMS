import { expect, test, type Locator, type Page } from '@playwright/test';

test.use({ viewport: { width: 320, height: 680 }, hasTouch: true, locale: 'ru-RU' });

const pupil = { id: 3, name: 'Учебный профиль', timezone: 'UTC', archived: false };
const lesson = {
  id: 1,
  student_id: pupil.id,
  title: 'Coffee shop',
  start: '2032-09-10T09:00:00Z',
  duration: 60,
  status: 'planned',
  published: true,
  version: 1,
  material_id: 1,
  material_version: 0,
  call_url: '',
};
const list = (items: unknown[] = []) => ({ items, next_cursor: null });

async function openForm(
  page: Page,
  role: 'guest' | 'teacher' | 'student' | 'support',
  hash: string,
  data: Record<string, unknown> = {},
  personal: 'ru' | 'en' | null = null,
) {
  const studio = { name: 'Учебная студия', slogan: '', mascot: false, default_language: 'ru' };
  const replies: Record<string, unknown> = {
    health: { status: 'ok', database: true, events: true },
    session: {
      ...studio,
      language: personal ?? 'ru',
      authenticated: role !== 'guest',
      setup_required: false,
      support_setup_required: false,
      csrf_token: 'demo',
    },
    me: {
      language: personal,
      id: 7,
      role,
      name: 'Test',
      timezone: 'UTC',
      student_id: role === 'student' ? pupil.id : null,
      version: 1,
      ...(role === 'teacher' && {
        studio: {
          ...studio,
          teacher: 'Test',
          timezone: 'UTC',
          duration: 60,
          voice_minutes: 10,
          messenger_url: '',
        },
      }),
    },
    home: { unread: 0, lessons: [], notifications: [], homework: [] },
    students: list([pupil]),
    lessons: list([lesson]),
    'students/3/lessons': list([lesson]),
    'students/3/plans': list(),
    ...data,
  };
  await page.route('**/api/v2/**', (route) => {
    const path = new URL(route.request().url()).pathname.slice('/api/v2/'.length);
    if (path === 'me/language' && route.request().method() === 'PUT' && role !== 'guest') {
      const { language } = route.request().postDataJSON();
      Object.assign(replies.session as object, { language: language ?? 'ru' });
      Object.assign(replies.me as object, { language });
      return route.fulfill({ json: { language } });
    }
    return path in replies && route.request().method() === 'GET'
      ? route.fulfill({ json: replies[path] })
      : route.fulfill({ status: 404, json: {} });
  });
  await page.routeWebSocket('**/ws/v2/**', () => {});
  await page.goto('/#' + hash);
}

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
  const clipped = await page
    .locator('dialog[open], fieldset:visible, label:visible, button:visible')
    .evaluateAll((elements) =>
      elements
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.outerHTML.slice(0, 100)),
    );
  expect(clipped).toEqual([]);
}

async function checkToggle(field: Locator) {
  const input = field.locator('input');
  const toggle = field.getByRole('button');
  const box = (await input.boundingBox())!;
  const eye = (await toggle.boundingBox())!;
  expect(eye.height).toBeGreaterThanOrEqual(44);
  expect(eye.y + eye.height / 2).toBeCloseTo(box.y + box.height / 2, 0);
  const inset = await input.evaluate((el) => parseFloat(getComputedStyle(el).paddingRight));
  expect(box.x + box.width - inset).toBeLessThanOrEqual(eye.x);
  await toggle.press('Enter');
  await expect(input).toHaveAttribute('type', 'text');
  await toggle.press('Enter');
  await expect(input).toHaveAttribute('type', 'password');
}

test('login and invitation keep long passwords clear of the reveal button', async ({ page }) => {
  await openForm(page, 'guest', '');
  const field = page.locator('.password-field');
  await field.locator('input').fill('mock'.repeat(32));
  await checkToggle(field);
  await page.getByRole('button', { name: 'У меня есть приглашение' }).click();
  await expect(page.locator('input[name=token]')).toBeFocused();
  await checkToggle(field);
  await fits(page);
});

test('the calendar keeps the year clear of the icon and the series editor keeps focus in view', async ({
  page,
}) => {
  await openForm(page, 'teacher', 'calendar/3/0/2032-09');
  const caption = page.locator('.month-field span');
  await expect(caption).toContainText('2032');
  for (const width of [320, 360, 1280]) {
    await page.setViewportSize({ width, height: 680 });
    const gap = await caption.evaluate((el) => {
      const icon = el.querySelector('svg')!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el.firstChild!);
      return (
        (icon.width ? icon.left : el.getBoundingClientRect().right) - range.getBoundingClientRect().right
      );
    });
    expect(gap).toBeGreaterThanOrEqual(4);
    await fits(page);
  }
  await page.setViewportSize({ width: 320, height: 450 });
  const trigger = page.getByRole('button', { name: 'План на месяц', exact: true });
  await trigger.press('Enter');
  const dialog = page.getByRole('dialog');
  const start = dialog.locator('input[name=start]');
  await expect(start).toBeFocused();
  await expect(start).toHaveCSS('outline-style', 'solid');
  const heights = await dialog
    .locator('select[name=student],input[name=start],input[name=duration]')
    .evaluateAll((fields) => fields.map((el) => el.getBoundingClientRect().height));
  expect(heights).toHaveLength(3);
  expect(new Set(heights).size).toBe(1);
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
  const days = dialog.getByRole('checkbox');
  await expect(days).toHaveCount(7);
  const weekday = dialog.locator('input[type=checkbox]:enabled').first();
  const checked = await weekday.isChecked();
  await weekday.press('Space');
  await expect(weekday).toBeChecked({ checked: !checked });
  const titles = dialog.locator('textarea[name=titles]');
  await titles.focus();
  await titles.press('Shift+Tab');
  const count = dialog.locator('input[name=count]');
  await expect(count).toBeFocused();
  const heading = (await dialog.locator('.dialog-heading').boundingBox())!;
  await expect
    .poll(async () => (await count.boundingBox())!.y)
    .toBeGreaterThan(heading.y + heading.height);
  await fits(page);
});

test('wrapping labels and hints keep paired teacher settings aligned', async ({ page }) => {
  await page.setViewportSize({ width: 1060, height: 800 });
  await openForm(page, 'teacher', 'settings');
  const duration = page.locator('input[name=duration]');
  await expect(duration).toBeVisible();
  await duration.evaluate((el) => {
    el.closest('label')!.firstChild!.textContent = 'Default lesson duration in minutes for new lessons';
  });
  const voice = page.locator('input[name=voice_minutes]');
  expect((await voice.boundingBox())!.y).toBeCloseTo((await duration.boundingBox())!.y, 0);
  await page.setViewportSize({ width: 320, height: 680 });
  expect((await voice.boundingBox())!.y).toBeGreaterThan((await duration.boundingBox())!.y);
  await fits(page);
});

test('lesson tools contain a long attachment name in the mobile editor', async ({ page }) => {
  await openForm(page, 'teacher', 'lesson/1', {
    'lessons/1/room': {
      role: 'teacher',
      lesson,
      blocks: [],
      summary: '',
      continuation: '',
      revision: '',
      private_note: '',
      profile_progress: { continuation: { value: '' }, revision: { value: '' } },
      classroom: { open: false, epoch: 0, relay: false, until: null },
    },
    'students/3/vocabulary': { ...list(), questions: [], questions_cursor: null },
  });
  await page.getByRole('button', { name: 'Инструменты', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const kind = dialog.locator('select[name=kind]');
  await kind.selectOption('file');
  const file = dialog.getByLabel('Файл урока');
  await file.setInputFiles({
    name: 'example'.repeat(20) + '.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('mock'),
  });
  expect((await file.boundingBox())!.width).toBeCloseTo((await kind.boundingBox())!.width, 0);
  expect((await file.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await fits(page);
});

test('dictionary filters have full touch targets and homework dates fit their dialog', async ({
  page,
}) => {
  const word = {
    id: 1,
    version: 1,
    term: 'example',
    translation: 'Пример',
    aliases: [],
    topic: 'Test',
    examples: [],
    definition: '',
  };
  await openForm(page, 'teacher', 'words/3', {
    'students/3/vocabulary': { ...list([word]), questions: [], questions_cursor: null },
  });
  const filter = page.getByRole('checkbox', { name: 'Без примеров' });
  await filter.check();
  expect(
    await filter.evaluate((el) => el.closest('label')!.getBoundingClientRect().height),
  ).toBeGreaterThanOrEqual(44);
  await page.getByRole('button', { name: 'Составить задания' }).click();
  const due = page.getByRole('dialog').locator('input[type=date]');
  await due.fill('2032-09-14');
  await expect(due).toHaveValue('2032-09-14');
  expect((await due.boundingBox())!.height).toBeCloseTo(
    (await page.getByRole('dialog').locator('select').first().boundingBox())!.height,
    0,
  );
  await fits(page);
});

for (const kind of ['choice', 'multi']) {
  test(
    'pupil can select a long ' + kind + ' option by keyboard without squeezing the control',
    async ({ page }) => {
      const options = [
        { id: 1, text: 'Example'.repeat(18) },
        { id: 2, text: 'Other' },
      ];
      await openForm(page, 'student', 'practice', {
        'students/3/independent': {
          skills: [],
          history: { total: 0, correct: 0, assisted: 0 },
          items: [
            { id: 1, kind, prompt: 'Choose', version: 1, block_revision_id: 1, options, assets: [] },
          ],
        },
      });
      const option = page.getByRole(kind === 'choice' ? 'radio' : 'checkbox').first();
      await option.press('Space');
      await expect(option).toBeChecked();
      await expect(option).toHaveCSS('outline-style', 'solid');
      const box = (await option.boundingBox())!;
      expect(box.width).toBe(box.height);
      expect(box.width).toBeGreaterThanOrEqual(18);
      await fits(page);
    },
  );
}

test('support can reveal and hide passwords and return focus from the dialog', async ({ page }) => {
  await openForm(page, 'support', 'today', {
    tunnels: { ...list(), server_configured: true },
    'admin/accounts': { ...list(), lesson_count: 0, student_count: 0, events_backend: 'memory' },
  });
  await page.getByRole('button', { name: 'Добавить туннель' }).click();
  await expect(page.locator('input[name=tunnel_id]')).toBeVisible();
  await fits(page);
  const trigger = page.getByRole('button', { name: 'Сменить пароль' });
  await trigger.press('Enter');
  await expect(page.locator('input[name=current_password]')).toBeFocused();
  await checkToggle(page.getByRole('dialog').locator('.password-field').last());
  await fits(page);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
});

test('language choice survives reload, respects sign-in edits and keeps the studio name', async ({
  page,
}) => {
  await openForm(page, 'guest', '');
  await page.getByLabel('Логин').fill('sample_user');
  await page.getByRole('button', { name: 'English' }).click();
  const confirm = page.getByRole('dialog');
  await confirm.getByRole('button', { name: 'Отмена' }).click();
  await expect(page.getByLabel('Логин')).toHaveValue('sample_user');
  await page.getByLabel('Логин').clear();
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { name: 'Учебная студия' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sign in to your studio' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'I have an invitation' }).click();
  await expect(page.getByLabel('Invitation code')).toBeFocused();
  await fits(page);
  await page.getByRole('button', { name: 'Русский' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect(page.getByRole('heading', { name: 'Вход в студию' })).toBeVisible();
});
for (const role of ['teacher', 'student'] as const) {
  test(role + ' settings preserve edits across a blocked language change', async ({ page }) => {
    await openForm(page, role, 'settings');
    await page.getByRole('button', { name: 'English' }).click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(page).toHaveURL(/#settings$/);
    const zone = page.getByRole('combobox', { name: 'Time zone', exact: true });
    await expect(zone).toHaveValue('UTC');
    await zone.selectOption('Asia/Almaty');
    await page.getByRole('button', { name: 'Русский' }).click();
    await expect(
      page.getByText('Save or discard your changes before switching languages.'),
    ).toBeVisible();
    await expect(zone).toHaveValue('Asia/Almaty');
    await fits(page);
  });
}
test('English teacher calendar and new student form keep names and localized dates', async ({
  page,
}) => {
  await openForm(page, 'teacher', 'calendar/3/0/2032-09', {}, 'en');
  await expect(page.locator('.month-field span')).toContainText('September 2032');
  await expect(page.getByRole('button', { name: 'Monthly plan', exact: true })).toBeVisible();
  await fits(page);
  await page.goto('/#students');
  await expect(page.getByRole('link', { name: /Учебный профиль/ }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Add student', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New student' });
  await expect(dialog.getByLabel('Name', { exact: true })).toBeVisible();
  await fits(page);
});
test('an open tab keeps its API language after a change in a second tab', async ({ page }) => {
  await openForm(page, 'guest', 'login');
  await page.getByLabel('Логин').fill('example');
  const second = await page.context().newPage();
  await openForm(second, 'guest', 'login');
  await expect(second.getByRole('heading', { name: 'Вход в студию' })).toBeVisible();
  const enRequest = second.waitForRequest('**/api/v2/session');
  await second.getByRole('button', { name: 'English' }).click();
  expect((await enRequest).headers()['x-dilms-language']).toBe('en');
  await expect(second.locator('html')).toHaveAttribute('lang', 'en');
  await page.bringToFront();
  await page.locator('input[name=password]').fill('fictional-input');
  const ruRequest = page.waitForRequest(
    (request) => request.url().endsWith('/api/v2/session') && request.method() === 'POST',
  );
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  expect((await ruRequest).headers()['x-dilms-language']).toBe('ru');
  await expect(page.getByLabel('Логин')).toHaveValue('example');
});

test('support can switch to English and reach tunnel setup on a phone', async ({ page }) => {
  await openForm(page, 'support', 'today', {
    tunnels: { ...list(), server_configured: true },
    'admin/accounts': { ...list(), lesson_count: 0, student_count: 0, events_backend: 'memory' },
  });
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.getByRole('heading', { name: 'Admin dashboard' })).toBeVisible();
  await page.getByRole('button', { name: 'Add tunnel' }).click();
  await expect(page.getByLabel('Tunnel ID', { exact: true })).toBeVisible();
  const key = page.getByLabel('OpenAI project key', { exact: true });
  await key.fill('fictional-input');
  await page.getByRole('button', { name: 'Русский' }).click();
  await expect(page.getByText('Save or discard your changes before switching languages.')).toBeVisible();
  await expect(key).toHaveValue('fictional-input');
  await fits(page);
});

test('tabbing to the English series topics keeps the whole field inside the dialog', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 450 });
  await page.clock.setFixedTime(new Date('2032-09-05T05:10:00Z'));
  await openForm(page, 'teacher', 'calendar/3/series/2032-09', {}, 'en');
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[name=duration]').focus();
  for (let i = 0; i < 8 && !(await dialog.locator('input[name=count]:focus').count()); i++)
    await page.keyboard.press('Tab');
  await expect(dialog.locator('input[name=count]')).toBeFocused();
  await page.keyboard.press('Tab');
  const titles = dialog.locator('textarea[name=titles]');
  await expect(titles).toBeFocused();
  await expect(titles).toBeInViewport({ ratio: 1 });
});

test('personal language can be reset independently of the studio switch', async ({ page }) => {
  await openForm(page, 'teacher', 'settings', {}, 'en');
  const english = page.getByRole('button', { name: 'English', exact: true });
  const russian = page.getByRole('button', { name: 'Русский', exact: true });
  await expect(english).toHaveText('EN');
  await expect(russian).toHaveText('RU');
  await expect(english).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('radio', { name: 'Русский' })).toBeChecked();
  await fits(page);
  const update = page.waitForRequest('**/api/v2/me/language');
  await page.getByRole('button', { name: 'Use the studio language' }).click();
  expect((await update).postDataJSON()).toEqual({ language: null });
  await expect(page.getByRole('heading', { name: 'Настройки' })).toBeVisible();
  await expect(russian).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.language-default')).toHaveCount(0);
  await page.getByRole('radio', { name: 'English' }).check();
  await expect(russian).toHaveAttribute('aria-pressed', 'true');
  await fits(page);
});

test('failed account preference save leaves the current language selected', async ({ page }) => {
  await openForm(page, 'student', 'settings');
  await page.route('**/api/v2/me/language', (route) => route.fulfill({ status: 503, json: {} }));
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.getByText('Не удалось сохранить язык. Попробуйте ещё раз.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Русский' })).toHaveAttribute('aria-pressed', 'true');
  await fits(page);
});
