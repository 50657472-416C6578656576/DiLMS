import { expect, test, type Page } from '@playwright/test';

const card = {
  id: 8,
  name: 'Алиса Тестова',
  level: 'A2',
  timezone: 'UTC',
  linked: true,
  archived: false,
  goal: 'Общение',
  call_url: '',
  profession: '',
  interests: '',
  preferences: '',
  version: 1,
  notes: { value: '' },
  continuation: { value: '' },
  revision: { value: '' },
};
const other = { ...card, id: 9, name: 'Борис Примеров' };
const lesson = {
  id: 21,
  student_id: card.id,
  title: 'На вокзале',
  duration: 60,
  status: 'planned',
  start: '2031-02-04T22:00:00Z',
  published: false,
  call_url: 'https://video.example/test',
};
const lessons = [
  { ...lesson, id: 20, title: 'Прошедший урок', status: 'completed', start: '2031-02-03T22:00:00Z' },
  lesson,
  { ...lesson, id: 22, title: 'Отменённый урок', status: 'cancelled', start: '2031-02-04T23:00:00Z' },
  { ...lesson, id: 23, title: 'В музее', start: '2031-02-06T09:00:00Z' },
];
const queue = Array.from({ length: 5 }, (_, i) => ({
  id: i + 1,
  student_id: i % 2 ? other.id : card.id,
  student_name: i % 2 ? other.name : card.name,
  lesson_id: 50 + i,
  lesson_title: 'Тема урока ' + (i + 1),
  block_id: 60 + i,
  mode: 'homework',
  assisted: false,
  priority: false,
  warmup: false,
  reinforcing: false,
  skill: '',
  prompt: 'Ответ ' + (i + 1),
  status: i % 2 ? 'submitted' : 'incorrect',
  due: i ? null : '2031-02-07',
}));

async function studio(page: Page) {
  const unexpected: string[] = [];
  await page.clock.setFixedTime(new Date('2031-02-04T22:15:00Z'));
  await page.route('**/api/v2/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice('/api/v2/'.length);
    const send = (json: unknown) => route.fulfill({ json });
    const list = (items: unknown[]) => send({ items, next_cursor: null });
    switch (path) {
      case 'health':
        return send({ status: 'ok', database: true, events: true });
      case 'session':
        return send({
          authenticated: true,
          setup_required: false,
          support_setup_required: false,
          name: 'Учебная студия',
          slogan: '',
          mascot: true,
          csrf_token: 'test',
        });
      case 'me':
        return send({
          id: 7,
          role: 'teacher',
          student_id: null,
          name: 'Преподаватель',
          timezone: 'Europe/Moscow',
          version: 1,
          studio: { name: 'Учебная студия', duration: 60, mascot: true, messenger_url: '' },
        });
      case 'home':
        return send({ unread: 0, lessons: [lesson], notifications: [] });
      case 'billing':
        return send({
          month: '2031-02',
          income: { EUR: '44.00' },
          accounts: [
            { student_id: card.id, name: card.name, price: '22.00', currency: 'EUR', balance: 2 },
            { student_id: other.id, name: other.name, price: null, currency: null, balance: 0 },
          ],
        });
      case 'students/8/bookmarks':
        return send({ items: [], teacher_id: 7, next_cursor: null });
      case 'library/items':
      case 'drafts':
      case 'notifications':
        return list([]);
      case 'students':
        return list(url.searchParams.get('archived') === 'true' ? [] : [card, other]);
      case 'students/8':
        return send(card);
      case 'students/8/plans':
        return list([]);
      case 'lessons':
      case 'students/8/lessons':
        return list(url.searchParams.get('from')?.startsWith('2031-03') ? [] : lessons);
      case 'review-queue': {
        const student = Number(url.searchParams.get('student_id'));
        const view = url.searchParams.get('view');
        const rows = [...queue];
        if (view === 'homework' || view === 'all') {
          rows.push({
            ...queue[0]!,
            id: 17,
            status: 'accepted',
            lesson_id: lesson.id,
            lesson_title: lesson.title,
            block_id: 81,
            prompt: 'Принятая работа',
            assisted: true,
            due: null,
          });
        }
        if (view === 'all') {
          rows.push({
            ...queue[0]!,
            id: 18,
            mode: 'classwork',
            status: 'correct',
            lesson_id: lesson.id,
            lesson_title: lesson.title,
            block_id: 82,
            prompt: 'Классная работа',
            due: null,
          });
        }
        const items = rows.filter((item) => !student || item.student_id === student);
        return send({ items, total: items.length, next_cursor: null });
      }
      default:
        unexpected.push(path);
        return route.fulfill({ status: 404, json: {} });
    }
  });
  return unexpected;
}

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('teacher sees today in the teacher zone, four answers, and a queue across pupils before filtering', async ({
  page,
}) => {
  const unexpected = await studio(page);
  await page.goto('/#today');
  await expect(page.getByText('Идёт занятие', { exact: true })).toBeVisible();
  await expect(page.getByText('Сегодня, 01:00–02:00')).toBeVisible();
  for (const name of ['План на месяц', 'Новое занятие']) {
    const trigger = page.getByRole('button', { name, exact: true });
    await trigger.click();
    await expect(page.getByRole('dialog', { name })).toBeVisible();
    await expect(page).toHaveURL(/#today$/);
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  }
  await expect(page.getByRole('link', { name: 'Открыть урок' })).toHaveAttribute('href', '#lesson/21');
  await expect(page.getByRole('link', { name: 'Видеовстреча' })).toHaveAttribute(
    'href',
    lesson.call_url,
  );
  const day = page.getByRole('region', { name: 'Расписание' });
  await expect(day.getByRole('heading', { name: 'Расписание на сегодня' })).toBeVisible();
  await expect(day.getByRole('link', { name: /01:00.*На вокзале.*Алиса Тестова/ })).toBeVisible();
  await expect(day.getByText('Отменённый урок')).toBeVisible();
  await expect(day.getByRole('button', { name: 'Изменить занятие · Отменённый урок' })).toBeVisible();
  await expect(day.getByText('В музее')).toHaveCount(0);

  await day.getByRole('button', { name: 'Изменить занятие · На вокзале' }).click();
  const settings = page.getByRole('dialog', { name: 'Настройки занятия' });
  await expect(settings.getByRole('button', { name: 'Изменить встречу' })).toBeVisible();
  await expect(settings.getByLabel('Статус')).toHaveValue('planned');
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await day.getByRole('button', { name: 'В корзину · На вокзале' }).click();
  await page
    .getByRole('dialog', { name: 'Подтвердите действие' })
    .getByRole('button', { name: 'Отмена' })
    .click();
  await expect(day.getByRole('link', { name: /На вокзале/ })).toBeVisible();
  const review = page.getByRole('region', { name: 'На проверку' });
  await expect(review.getByRole('heading')).toHaveText('На проверку · 5');
  await expect(review.locator('a[href^="#work/"]')).toHaveCount(4);
  await expect(
    review.getByRole('link', { name: /Алиса Тестова.*Тема урока 1.*Ответ 1.*Есть ошибка/ }),
  ).toHaveAttribute('href', '#work/50/60');
  await expect(review.getByText('Ответ 5')).toHaveCount(0);
  await review.getByRole('link', { name: 'Все работы' }).click();
  const filter = page.getByRole('combobox', { name: 'Ученик', exact: true });
  await expect(filter).toHaveValue('0');
  await expect(page.getByRole('region', { name: 'Общая очередь' }).getByRole('link')).toHaveCount(5);
  await filter.selectOption('8');
  await expect(page).toHaveURL(/#works\/8$/);
  await expect(page.getByRole('button', { name: 'На проверке · 3' })).toBeVisible();
  await expect(page.getByText('Ответ 2')).toHaveCount(0);
  await page.getByRole('button', { name: 'На дом', exact: true }).click();
  const accepted = page.getByRole('link', { name: /На вокзале.*С помощью.*Принятая работа/ });
  await expect(accepted).toHaveAttribute('href', '#work/21/81');
  await expect(page.getByRole('button', { name: 'На дом · 4' })).toBeVisible();
  await expect(page.getByText('Классная работа')).toHaveCount(0);
  await filter.selectOption('0');
  await expect(page).toHaveURL(/#works\/homework$/);
  await expect(page.getByRole('button', { name: 'На дом · 6' })).toBeVisible();
  await expect(accepted).toBeVisible();
  await expect(page.getByText('Ответ 2')).toBeVisible();
  await filter.selectOption('8');
  await expect(page).toHaveURL(/#works\/8\/homework$/);
  await expect(page.getByRole('button', { name: 'На дом · 4' })).toBeVisible();
  await page.getByRole('button', { name: 'Все', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Все · 5' })).toBeVisible();
  await expect(accepted).toBeVisible();
  await expect(page.getByRole('link', { name: /Классная работа/ })).toHaveAttribute(
    'href',
    '#lesson/21/82',
  );
  await filter.selectOption('0');
  await expect(page).toHaveURL(/#works\/all$/);
  await expect(page.getByRole('button', { name: 'Все · 7' })).toHaveAttribute('aria-pressed', 'true');
  await expect(accepted).toBeVisible();
  await expect(page.getByText('Ответ 2')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/#works\/8\/all$/);
  await expect(page.getByText('Классная работа')).toBeVisible();
  expect(unexpected).toEqual([]);
});

test('mobile directory keeps an enrolment draft and opens the pupil’s lesson history and planning', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const unexpected = await studio(page);
  await page.goto('/#students');
  const alice = page.getByRole('link', { name: /Алиса Тестова/ });
  await expect(alice).toContainText('01:00');
  await expect(page.getByRole('link', { name: /Борис Примеров/ })).toContainText('Нет занятий');
  const name = page.getByLabel('Имя', { exact: true });
  await expect(name).toBeHidden();
  await page.getByRole('button', { name: 'Добавить ученика' }).click();
  await name.fill('Новый ученик');
  await fits(page);
  await page.getByRole('button', { name: 'Свернуть анкету' }).click();
  await page.getByRole('button', { name: 'Добавить ученика' }).click();
  await expect(name).toHaveValue('Новый ученик');
  await page.getByRole('button', { name: 'Свернуть анкету' }).click();
  await page.getByRole('searchbox', { name: 'Поиск по имени' }).fill('АЛИСА');
  await expect(page.getByRole('link', { name: /Борис Примеров/ })).toHaveCount(0);
  page.once('dialog', (dialog) => void dialog.accept());
  await alice.click();
  const schedule = page.getByRole('region', { name: 'Занятия ученика' });
  await expect(schedule.getByRole('link', { name: /На вокзале/ })).toHaveAttribute('href', '#lesson/21');
  await expect(schedule.getByText('Прошедший урок')).toHaveCount(0);
  await schedule.getByRole('button', { name: 'Все занятия' }).click();
  await expect(schedule.getByText('Прошедший урок')).toBeVisible();
  for (const name of ['Новое занятие', 'План на месяц'])
    await expect(schedule.getByRole('button', { name })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Работы ученика' })).toHaveAttribute('href', '#works/8');
  await fits(page);
  await page.getByLabel('Месяц', { exact: true }).fill('2031-03');
  await expect(page).toHaveURL(/#student\/8\/2031-03$/);
  await schedule.getByRole('button', { name: 'План на месяц' }).click();
  await expect(page).toHaveURL(/#student\/8\/2031-03$/);
  const form = page
    .getByRole('dialog', { name: 'План на месяц' })
    .getByRole('region', { name: 'Запланировать' });
  const date = form.getByLabel(/Дата и время/);
  await expect(form.getByRole('button', { name: 'Серия' })).toHaveAttribute('aria-pressed', 'true');
  await expect(form.getByRole('combobox', { name: 'Ученик' })).toHaveValue('8');
  await expect(date).toBeFocused();
  await expect(date).toBeInViewport();
  await expect(date).toHaveValue('2031-03-01T10:00');
  await page.keyboard.press('Escape');
  await expect(schedule.getByRole('button', { name: 'План на месяц' })).toBeFocused();
  await fits(page);
  expect(unexpected).toEqual([]);
});

test('returning to review restores the cursor and rereads the remaining answers', async ({ page }) => {
  await studio(page);
  let pageTwo = 'На второй странице';
  await page.route('**/api/v2/review-queue*', (route) => {
    const next = new URL(route.request().url()).searchParams.get('cursor') === 'more';
    return route.fulfill({
      json: {
        items: next ? [{ ...queue[0], prompt: pageTwo }] : [queue[0]],
        total: 26,
        next_cursor: next ? null : 'more',
      },
    });
  });
  await page.goto('/#works');
  await page.getByRole('button', { name: 'Следующие работы' }).click();
  await expect(page.getByText('На второй странице')).toBeVisible();
  await page.getByRole('navigation').getByRole('link', { name: 'Ученики' }).click();
  await expect(page.getByRole('heading', { name: 'Ученики', exact: true })).toBeVisible();
  pageTwo = 'Следующий ответ';
  await page.goBack();
  await expect(page.getByText('Следующий ответ')).toBeVisible();
  await page.getByRole('button', { name: 'Назад' }).click();
  await expect(page.getByRole('button', { name: 'Следующие работы' })).toBeVisible();
});

test('teacher can override the current lesson across screens and return to automatic selection', async ({
  page,
}) => {
  const unexpected = await studio(page);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/#today');
  const panel = page.getByRole('navigation', { name: 'Панель ученика' });
  const choose = panel.getByRole('combobox', { name: 'Выбор ученика' });
  const words = panel.getByRole('link', { name: 'Словарь' });
  await expect(page.getByRole('link', { name: 'ChatGPT и MCP' })).toBeInViewport();
  await expect(words).toBeInViewport();
  await expect(choose).toHaveValue('auto');
  await expect(words).toHaveAttribute('href', '#words/8');
  await choose.selectOption('9');
  await page.getByRole('link', { name: 'Ученики', exact: true }).click();
  await expect(page).toHaveURL(/#students$/);
  await expect(words).toHaveAttribute('href', '#words/9');
  await expect(panel.getByRole('link', { name: 'Прогресс' })).toHaveAttribute('href', '#progress/9');
  await expect(panel.getByRole('link', { name: 'Оплата' })).toHaveAttribute('href', '#billing/9');
  await choose.selectOption('auto');
  await expect(words).toHaveAttribute('href', '#words/8');
  await fits(page);
  expect(unexpected).toEqual([]);
});

test('legacy section links retain their destination and the studio overview opens in place', async ({
  page,
}) => {
  const unexpected = await studio(page);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/#today');
  const overview = page.getByRole('button', { name: 'Сводка оплат' });
  await overview.click();
  const summary = page.getByRole('dialog', { name: 'Оплаты студии' });
  await expect(summary.getByText('44.00 EUR')).toBeVisible();
  await expect(summary.getByRole('link', { name: /Борис Примеров.*Тариф не настроен/ })).toHaveAttribute(
    'href',
    '#billing/9',
  );
  await fits(page);
  await page.keyboard.press('Escape');
  await expect(overview).toBeFocused();
  await expect(page).toHaveURL(/#today$/);
  await page.goto('/#work');
  await expect(page.getByText('Ответ 1', { exact: true })).toBeVisible();
  await page.goto('/#bookmarks/8');
  await expect(page.getByRole('heading', { name: 'Предложено к обсуждению' })).toBeVisible();
  await expect(page.getByRole('link', { name: /← Алиса Тестова/ })).toHaveAttribute(
    'href',
    '#student/8',
  );
  await fits(page);
  await page.goto('/#library');
  const nav = page.getByRole('navigation', { name: 'Материалы преподавателя' });
  await expect(nav.getByRole('link', { name: 'Библиотека' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Библиотека' })).toBeVisible();
  await nav.getByRole('link', { name: 'Из чата' }).click();
  await expect(page).toHaveURL(/#drafts$/);
  await expect(page.getByRole('heading', { name: 'Библиотека' })).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Библиотека' })).toBeVisible();
  await fits(page);
  expect(unexpected).toEqual([]);
});
