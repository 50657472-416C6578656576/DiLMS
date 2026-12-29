import { expect, test, type Page } from '@playwright/test';

// Keep this independent of studio.spec.ts, which starts with an empty database.
async function pupil(page: Page, data: Record<string, unknown>) {
  await page.clock.setFixedTime(new Date('2038-04-04T22:30:00Z'));
  const replies: Record<string, unknown> = {
    health: { status: 'ok', database: true, events: true },
    session: {
      authenticated: true,
      setup_required: false,
      support_setup_required: false,
      csrf_token: 'sample',
      name: 'Practice',
      slogan: '',
      mascot: true,
    },
    me: {
      id: 7,
      student_id: 3,
      name: 'Pupil',
      timezone: 'Asia/Shanghai',
      role: 'student',
      version: 1,
      messenger_url: '',
    },
    home: { unread: 0, notifications: [], homework: [], lessons: [] },
    lessons: { items: [], next_cursor: null },
    'students/3/assignments': { items: [], next_cursor: null },
    'students/3/bookmarks': { items: [], teacher_id: 1, next_cursor: null },
    'students/3/vocabulary': { items: [], questions: [], next_cursor: null, questions_cursor: null },
    'students/3/reviews': { items: [], next_cursor: null },
    'students/3/independent': {
      history: { correct: 0, total: 0, assisted: 0 },
      skills: [],
      items: [],
      next_cursor: null,
    },
    ...data,
  };
  await page.route('**/api/v2/**', (route) => {
    const path = new URL(route.request().url()).pathname.slice('/api/v2/'.length);
    if (path in replies) return route.fulfill({ json: replies[path] });
    return route.fulfill({ status: 404, json: { code: 'missing', message: 'Запись недоступна.' } });
  });
  await page.goto('/#today');
}

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('320px pupil can resume a private draft without a meeting and find feedback by keyboard', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 750 });
  const active = {
    id: 4,
    lesson_id: 8,
    block_id: 2,
    mode: 'homework',
    status: 'draft',
    priority: true,
    prompt: 'Explain the change',
    skill: 'Writing',
    due: '2038-04-05',
    attempts: [],
    draft: null,
  };
  const submitted = {
    ...active,
    id: 5,
    block_id: 3,
    priority: false,
    status: 'accepted',
    prompt: 'Earlier exercise',
    due: '2038-04-03',
    attempts: [
      {
        feedback: [
          { id: 8, body: 'Nicely done', kind: 'accepted' },
          { id: 5, body: 'Earlier comment', kind: 'comment' },
        ],
      },
    ],
  };
  await pupil(page, {
    'students/3/assignments': { items: [submitted, active], next_cursor: null },
    'assignments/4': { ...active, draft: { type: 'text', value: 'A private draft' } },
  });
  await expect(page.getByRole('heading', { name: 'Время для практики' })).toBeVisible();
  for (const name of ['Открыть задание', 'У меня пять минут', /Продолжить/])
    await expect(page.getByRole('link', { name })).toHaveAttribute('href', '#work/8/2');
  const deadline = page.getByText('Сдать сегодня');
  await expect(deadline).toBeInViewport({ ratio: 1 });
  const menu = page.getByRole('navigation', { name: 'Основное меню' });
  const bottom = await deadline.evaluate((el) => el.getBoundingClientRect().bottom);
  expect(bottom).toBeLessThanOrEqual(await menu.evaluate((el) => el.getBoundingClientRect().top));
  await expect(page.getByText('Сохранено · A private draft')).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Прогресс', exact: true })).toHaveAttribute(
    'href',
    '#progress',
  );
  await fits(page);
  await page.getByRole('link', { name: 'Все работы' }).press('Enter');
  await expect(page.getByRole('button', { name: 'В работе · 1' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByText('Earlier exercise')).toHaveCount(0);
  await page.getByRole('button', { name: 'Сдано · 1' }).press('Space');
  await expect(page).toHaveURL(/#works\/done$/);
  await expect(page.getByText('Отзыв преподавателя · Nicely done')).toBeVisible();
  await expect(page.getByText(/Срок прошёл/)).toHaveCount(0);
  await expect(page.getByText(/A private draft/)).toHaveCount(0);
  await fits(page);
  await page.getByRole('link', { name: 'На потом' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'На потом' })).toBeVisible();
  await expect(page.getByText('Нет закладок')).toBeVisible();
  await fits(page);
  await page.goto('/#practice');
  await expect(page.getByText('Нет пройденных упражнений.')).toBeVisible();
});

test('360px pupil sees a current lesson in local time and review before a long word list', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const words = Array.from({ length: 20 }, (_, i) => ({
    id: i + 1,
    version: 1,
    term: 'example' + i,
    translation: 'Пример ' + i,
    aliases: [],
    topic: '',
    examples: [],
    definition: '',
    own: true,
    archived: false,
  }));
  await pupil(page, {
    home: {
      lessons: [{ id: 5, version: 1, duration: 60, start: '2038-04-04T22:00:00Z' }],
      next_call_url: 'https://example.test/lesson',
      notifications: [],
      unread: 0,
    },
    lessons: {
      items: [
        {
          id: 5,
          version: 1,
          title: 'Lesson now',
          start: '2038-04-04T22:00:00Z',
          duration: 60,
          status: 'planned',
        },
        {
          id: 6,
          title: 'Future lesson',
          start: '2038-04-08T22:00:00Z',
          duration: 60,
          status: 'planned',
        },
      ],
      next_cursor: null,
    },
    'students/3/vocabulary': { items: words, questions: [], next_cursor: null, questions_cursor: null },
    'students/3/reviews': { items: [{ ...words[0], entry_id: 1 }], next_cursor: null },
    'students/3/plans': {
      items: [{ id: 2, version: 1, month: '2038-04', goal: 'Explain a route to a new visitor.' }],
      next_cursor: null,
    },
  });
  await expect(page.getByText('Идёт занятие', { exact: true })).toBeVisible();
  await expect(page.getByText(/Сегодня, 06:00–07:00/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Открыть урок' })).toHaveAttribute('href', '#lesson/5');
  await expect(page.getByRole('link', { name: 'К звонку' })).toHaveAttribute(
    'href',
    'https://example.test/lesson',
  );
  await expect(page.getByRole('link', { name: /У меня пять минут/ })).toHaveAttribute('href', '#quick');
  await fits(page);
  await page.clock.setFixedTime(new Date('2038-04-06T00:00:00Z'));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Ближайшие уроки' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Future lesson/ })).toHaveAttribute('href', '#lesson/6');
  await page.getByRole('link', { name: 'Все уроки' }).click();
  await expect(page.getByRole('heading', { name: 'Цель месяца' })).toBeVisible();
  await expect(page.getByText('Explain a route to a new visitor.')).toBeVisible();
  await fits(page);
  await page.goto('/#words');
  await expect(page.getByRole('heading', { name: 'Повторение на сегодня' })).toBeInViewport();
  const training = page.getByRole('button', { name: 'Повторить слова' });
  await training.press('Enter');
  await expect(
    page.getByRole('dialog', { name: 'Тренировка слов' }).getByLabel('Ваш ответ'),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(training).toBeFocused();
  await expect(page.getByRole('button', { name: 'К списку слов' })).toBeEnabled();
  await page.getByRole('button', { name: 'К списку слов' }).press('Enter');
  const search = page.getByRole('searchbox');
  await expect(search).toBeFocused();
  await search.fill('example19');
  await expect(page.getByRole('heading', { name: 'example19' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'example0' })).toHaveCount(0);
  await fits(page);
});

test('notification opens the published report month rather than the current month', async ({ page }) => {
  const notices = [
    {
      key: 'returned',
      kind: 'returned',
      title: 'Нужна доработка · Essay',
      lesson_id: 8,
      block_id: 15,
      report_month: null,
      read: true,
    },
    {
      key: 'report',
      kind: 'report',
      title: 'Опубликован отчёт · 2038-02',
      lesson_id: null,
      block_id: null,
      report_month: '2038-02',
      read: false,
    },
  ];
  await pupil(page, {
    home: { unread: 1, notifications: notices, lessons: [] },
    notifications: { items: notices, next_cursor: null },
    'students/3/progress': {
      completed: 1,
      minutes: 60,
      missed: 0,
      finished: 1,
      homework: 1,
      attempts: 1,
      correct: 1,
      independent_correct: 1,
      assisted: 0,
      vocabulary_correct: 0,
      vocabulary_attempts: 0,
      average_score: null,
      comparisons: [],
    },
    'students/3/reports/2038-02': { id: 8, month: '2038-02', published: true, text: 'February report' },
    'students/3/reports/2038-03': { id: 9, month: '2038-03', published: true, text: 'March report' },
  });
  await page.goto('/#inbox');
  await expect(page.getByRole('link', { name: 'Нужна доработка · Essay' })).toHaveAttribute(
    'href',
    '#work/8/15',
  );
  await page.route('**/api/v2/notifications/read', (route) => route.fulfill({ json: {} }));
  const read = page.waitForRequest('**/api/v2/notifications/read');
  await page.getByRole('link', { name: 'Опубликован отчёт · 2038-02' }).press('Enter');
  expect((await read).postDataJSON()).toEqual({ keys: ['report'] });
  await expect(page.getByLabel('Месяц', { exact: true })).toHaveValue('2038-02');
  await expect(page.getByText('February report')).toBeVisible();
  await page.getByLabel('Месяц', { exact: true }).fill('2038-03');
  await expect(page).toHaveURL(/#progress\/3\/2038-03$/);
  await expect(page.getByText('March report')).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel('Месяц', { exact: true })).toHaveValue('2038-02');
  await expect(page.getByText('February report')).toBeVisible();
});

test('bell keeps the same screen across sizes, restores focus and retries only unread receipts', async ({
  page,
}) => {
  const items = Array.from({ length: 102 }, (_, index) => ({
    key: 'task-' + index,
    kind: 'homework',
    title: 'Тема задания ' + index,
    lesson_id: 4,
    block_id: 5,
    due: '2038-04-06',
    report_month: null,
    read: index === 101,
  }));
  const home = { unread: 101, notifications: items.slice(0, 3), lessons: [], homework: [] };
  const receipts: string[][] = [];
  await page.setViewportSize({ width: 1366, height: 800 });
  await pupil(page, { home, notifications: { items, next_cursor: null } });
  await page.route('**/api/v2/notifications/read', (route) => {
    const { keys } = route.request().postDataJSON() as { keys: string[] };
    receipts.push(keys);
    if (receipts.length === 2)
      return route.fulfill({ status: 503, json: { code: 'offline', message: 'Сбой' } });
    for (const item of items) if (keys.includes(item.key)) item.read = true;
    home.unread = items.filter((item) => !item.read).length;
    return route.fulfill({ json: {} });
  });
  const bell = page.getByRole('button', { name: 'Уведомления' });
  const panel = page.getByRole('dialog', { name: 'Уведомления' });
  await expect(bell).toHaveAccessibleDescription('Непрочитанных уведомлений: 101');
  await bell.press('Enter');
  await expect(panel.getByRole('button', { name: 'Закрыть' })).toBeFocused();
  await expect(panel.getByText('Сдать до 6 апреля').first()).toBeVisible();
  expect(await panel.evaluate((n) => n.matches(':modal'))).toBe(false);
  const a = await bell.boundingBox(),
    b = await panel.boundingBox();
  expect(Math.abs(a!.x + a!.width - b!.x - b!.width)).toBeLessThan(20);
  expect(b!.y).toBeGreaterThan(a!.y);
  await page.keyboard.press('Escape');
  await expect(bell).toBeFocused();
  await bell.click();
  await page.getByRole('heading', { name: 'Сегодня', exact: true }).click();
  await expect(panel).toBeHidden();
  await bell.click();
  await page.setViewportSize({ width: 320, height: 540 });
  await expect(page.locator('dialog:modal')).toBeVisible();
  await fits(page);
  await expect(panel.getByRole('link').first()).toHaveAttribute('href', '#work/4/5');
  const readAll = panel.getByRole('button', { name: 'Прочитать все' });
  await readAll.click();
  await expect(panel.getByRole('alert')).toContainText('повторите');
  await expect(panel.getByRole('status')).toHaveText('Непрочитанные · 1');
  await readAll.click();
  await expect(panel.getByRole('status')).toHaveText('Непрочитанные · 0');
  expect(receipts).toEqual([items.slice(0, 100).map((item) => item.key), ['task-100'], ['task-100']]);
  await page.keyboard.press('Escape');
  await expect(bell).toBeFocused();
  await expect(bell).not.toHaveAttribute('aria-describedby');
  await expect(page).toHaveURL(/#today$/);
});
