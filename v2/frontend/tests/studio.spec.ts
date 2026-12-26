import { expect, test, type Page } from '@playwright/test';

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
}
const password = 'Only-for-testing-28!';

test('teacher creates a studio, student joins on mobile and submits the published exercise', async ({
  page,
  browser,
}) => {
  const token = process.env.V2_SETUP_TOKEN;
  if (!token) throw Error('V2_SETUP_TOKEN is required for a new isolated test studio');
  const student = await browser.newPage({
    viewport: { width: 360, height: 800 },
    timezoneId: 'Asia/Almaty',
  });
  const errors: string[] = [];
  for (const tab of [page, student]) {
    tab.on('pageerror', (error) => errors.push(error.name));
    tab.on('dialog', (dialog) => void dialog.accept());
  }
  await page.goto('/');
  await page.getByLabel('Название студии').fill('Синтетическая студия');
  await page.getByLabel('Имя', { exact: true }).fill('Преподаватель');
  await page.getByLabel('Часовой пояс').fill('Europe/Moscow');
  await page.getByLabel('Код приглашения').fill(token);
  await page.getByLabel('Логин').fill('test_teacher');
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Создать студию' }).click();
  await page.getByRole('link', { name: 'Ученики' }).click();
  await page.getByLabel('Имя', { exact: true }).fill('Тестовый ученик');
  await page.getByLabel('Часовой пояс').fill('Asia/Almaty');
  await page.getByRole('button', { name: 'Добавить ученика' }).click();
  await page.getByRole('button', { name: 'Пригласить ученика' }).click();
  const invitation = await page.locator('output').innerText();
  await student.goto('/');
  await student.getByRole('button', { name: 'У меня есть приглашение' }).click();
  await student.getByLabel('Код приглашения').fill(invitation);
  await student.getByLabel('Логин').fill('test_pupil');
  await student.getByLabel('Пароль').fill(password);
  await student.getByRole('button', { name: 'Принять приглашение' }).click();
  await expect(student.getByRole('heading', { name: 'Сегодня' })).toBeVisible();
  await fits(student);
  await page.getByRole('navigation').getByText('Календарь').click();
  await page.getByRole('button', { name: 'Серия', exact: true }).click();
  await page.getByLabel(/Дата и время/).fill('2037-02-01T10:00');
  await page.getByLabel('Темы по одной на строку').fill('Presentation skills');
  await page.getByRole('button', { name: 'Проверить даты' }).click();
  await page.getByRole('button', { name: 'Подтвердить серию' }).click();
  await expect(page.locator('article.entry')).toHaveCount(8);
  await page.getByRole('link', { name: 'Presentation skills' }).click();
  await page.getByLabel('Текст блока').fill('The app doesn’t ___ after the update.');
  await page.getByLabel('Ответы по одному на строку').fill('open');
  await page.getByLabel('Открыть ученику после публикации').check();
  await page.getByRole('button', { name: 'Добавить блок', exact: true }).click();
  await expect(page.locator('article.block')).toHaveCount(1);
  await page.getByRole('button', { name: 'Опубликовать', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Снять с публикации' })).toBeVisible();
  await fits(page);
  const lesson = page.url();
  const previewRequests: string[] = [];
  const previewSockets: string[] = [];
  page.on('websocket', (socket) => previewSockets.push(socket.url()));
  page.on('request', (req) => {
    if (/\/(room|chat|board)$/.test(req.url())) previewRequests.push(req.url());
  });
  const response = page.waitForResponse((res) => res.url().endsWith('/preview'));
  await page.getByRole('link', { name: 'Предпросмотр' }).click();
  const preview = await (await response).text();
  await expect(page.getByText('The app doesn’t ___ after the update.')).toBeVisible();
  expect(preview).not.toMatch(/"(call_url|answer_key|private_note|profile_progress)"/);
  expect(previewRequests).toEqual([]);
  expect(previewSockets).toEqual([]);
  await student.goto(lesson);
  await student.getByLabel('Ваш ответ').fill('opens');
  await expect(student.getByRole('status').filter({ hasText: 'Сохранено' })).toBeVisible();
  await student.reload();
  await expect(student.getByLabel('Ваш ответ')).toHaveValue('opens');
  await student.getByLabel('Ваш ответ').fill('open');
  await student.getByRole('button', { name: 'Проверить', exact: true }).click();
  await expect(student.getByText(/Попытка 1 · Верно/)).toBeVisible();
  await fits(student);
  await expect(student.getByText('Только мне', { exact: false })).toHaveCount(0);
  await page.getByRole('link', { name: /Вернуться к редактору/ }).click();
  await liveClass(page, student);
  await homework(page, student);
  await secondLesson(page, student);
  await report(page, student);
  await student.getByRole('button', { name: 'Выйти' }).click();
  await expect(student.getByRole('heading', { name: 'Вход в студию' })).toBeVisible();
  expect(errors).toEqual([]);
  await student.close();
});

async function liveClass(teacher: Page, student: Page) {
  await teacher.getByRole('button', { name: 'Открыть класс', exact: true }).click();
  await expect(student.getByText('Класс открыт')).toBeVisible();
  for (const page of [teacher, student])
    await page.getByRole('button', { name: 'Чат', exact: true }).click();
  await student.getByLabel('Сообщение', { exact: true }).fill('Can we practise this?');
  await student.getByRole('button', { name: 'Отправить', exact: true }).click();
  await expect(teacher.getByText('Can we practise this?', { exact: true })).toBeVisible();
  await teacher.getByRole('button', { name: 'Удалить сообщение' }).click();
  await expect(student.getByText('Сообщение удалено')).toBeVisible();
  for (const page of [teacher, student])
    await page.getByRole('button', { name: 'Доска', exact: true }).click();
  await teacher.getByLabel('Текст для вставки касанием').fill('Review');
  await teacher.locator('svg.canvas').click();
  await expect(student.locator('svg.canvas text')).toHaveText('Review');
  await teacher.getByRole('button', { name: 'Отменить моё действие' }).click();
  await expect(student.locator('svg.canvas text')).toHaveCount(0);
  await fits(student);
  await teacher.getByRole('button', { name: 'Закрыть класс' }).click();
  await expect(student.getByText('Класс закрыт')).toBeVisible();
}

async function homework(teacher: Page, student: Page) {
  await teacher.getByText('Дать на дом', { exact: true }).click();
  await teacher.getByLabel('Срок сдачи').fill('2037-02-20');
  await teacher.getByLabel('Главное задание', { exact: true }).check();
  await teacher.getByRole('button', { name: 'Выдать задание' }).click();
  await expect(student.getByText('До отправки ответ виден только вам')).toBeVisible();
  await student.getByRole('navigation').getByRole('link', { name: 'Сегодня' }).click();
  await student.getByRole('link', { name: 'У меня пять минут', exact: true }).click();
  await expect(student.getByText('До отправки ответ виден только вам')).toBeVisible();
  await student.getByLabel('Ваш ответ').fill('PRIVATE_MARKER');
  await expect(student.getByRole('status').filter({ hasText: 'Сохранено' })).toBeVisible();
  const check = teacher.waitForResponse((response) => response.url().endsWith('/room'));
  await teacher.reload();
  expect(await (await check).text()).not.toContain('PRIVATE_MARKER');
  await student.getByLabel('Ваш ответ').fill('open');
  let committed = 0;
  await student.route(
    '**/assignments/*/attempts',
    async (route) => {
      const response = await route.fetch();
      if (response.ok()) committed++;
      await route.abort('failed');
    },
    { times: 1 },
  );
  await student.getByRole('button', { name: 'Сдать', exact: true }).click();
  await expect(student.getByText(/Попытка 1 · Верно/)).toBeVisible();
  expect(committed).toBe(1);
  await expect(teacher.getByText(/Попытка 1 · Верно/)).toBeVisible();
  await teacher.getByText('Проверить ответ', { exact: true }).click();
  await teacher.getByLabel('Комментарий к попытке').fill('Good work');
  await teacher.getByRole('button', { name: 'Оставить комментарий' }).click();
  await expect(student.getByText('Good work', { exact: false })).toBeVisible();
  await teacher.getByRole('button', { name: 'Подтвердить решение' }).click();
  await expect(
    student.locator('article.block').getByText('Принято', { exact: true }).first(),
  ).toBeVisible();
}

async function secondLesson(teacher: Page, student: Page) {
  await teacher.goto('/#calendar/0/0/2037-02');
  await teacher.getByRole('link', { name: 'Урок 2', exact: true }).click();
  await teacher.getByLabel('Формат', { exact: false }).first().selectOption('open');
  await teacher.getByLabel('Текст блока').fill('Describe the update.');
  await teacher.getByLabel('Открыть ученику после публикации').check();
  await teacher.getByRole('button', { name: 'Добавить блок', exact: true }).click();
  await expect(teacher.locator('article.block')).toHaveCount(1);
  await teacher.getByRole('button', { name: 'Опубликовать', exact: true }).click();
  await expect(teacher.getByRole('button', { name: 'Открыть класс' })).toBeVisible();
  await student.goto(teacher.url());
  await student.getByLabel('Ваш ответ').fill('It opens now.');
  await expect(teacher.getByText('Текущий ответ · It opens now.')).toBeVisible();
  await teacher.getByText('Дать на дом', { exact: true }).click();
  await expect(teacher.getByLabel('Как начать')).toHaveValue('continue');
  await teacher.getByRole('button', { name: 'Выдать задание' }).click();
  await expect(student.getByRole('button', { name: 'Сдать', exact: true })).toBeVisible();
  await expect(student.getByLabel('Ваш ответ')).toHaveValue('It opens now.');
  await student.getByRole('button', { name: 'Сдать', exact: true }).click();
  await teacher.getByText('Проверить ответ', { exact: true }).click();
  await teacher.getByLabel('Решение', { exact: false }).selectOption('returned');
  await teacher.getByLabel('Пояснение').fill('Add a reason');
  await teacher.getByRole('button', { name: 'Подтвердить решение' }).click();
  await expect(student.getByText('Add a reason', { exact: false })).toBeVisible();
  await expect(student.getByLabel('Ваш ответ')).toHaveValue('It opens now.');
  const cleared = student.waitForResponse(
    (response) => response.url().endsWith('/draft') && response.request().method() === 'PUT',
  );
  await student.getByLabel('Ваш ответ').clear();
  const saved = await cleared;
  expect(saved.ok()).toBe(true);
  expect(saved.request().postDataJSON()).toMatchObject({ answer: null });
  await student.reload();
  await expect(student.getByLabel('Ваш ответ')).toHaveValue('');
  await expect(student.locator('.attempt .answer')).toHaveText('It opens now.');
  await student.getByLabel('Ваш ответ').fill('It opens after the fix.');
  await student.getByRole('button', { name: 'Сдать', exact: true }).click();
  await expect(teacher.getByText(/Попытка 2 · Ручная проверка/)).toBeVisible();
  await teacher.getByText('Проверить ответ', { exact: true }).click();
  await teacher.getByRole('button', { name: 'Подтвердить решение' }).click();
  await expect(
    student.locator('article.block').getByText('Принято', { exact: true }).first(),
  ).toBeVisible();
}

async function report(teacher: Page, student: Page) {
  await teacher.goto('/#billing');
  await teacher.getByLabel('Стоимость занятия').fill('25.00');
  await teacher.getByLabel('Валюта').fill('EUR');
  await teacher.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await teacher.getByLabel(/Сумма в EUR/).fill('100');
  await teacher.getByLabel('Изменение числа занятий').fill('4');
  await teacher.getByRole('button', { name: 'Внести запись' }).click();
  await expect(teacher.getByText('Осталось занятий · 4')).toBeVisible();
  await teacher.goto('/#calendar/0/0/2037-02');
  for (const title of ['Presentation skills', 'Урок 2']) {
    const entry = teacher
      .locator('article.entry')
      .filter({ has: teacher.getByRole('link', { name: title, exact: true }) });
    await entry.getByRole('button', { name: 'Изменить', exact: true }).click();
    await entry.getByLabel('Статус').selectOption('completed');
    await entry.getByRole('button', { name: 'Изменить встречу' }).click();
    await expect(entry.locator('small').filter({ hasText: 'Проведено' })).toBeVisible();
  }
  await teacher.goto('/#billing');
  await expect(teacher.getByText('Осталось занятий · 2')).toBeVisible();
  await teacher.goto('/#progress');
  await teacher.getByLabel('Месяц', { exact: true }).fill('2037-02');
  await expect(teacher.getByRole('heading', { name: '2 занятий · 120 мин' })).toBeVisible();
  await teacher.getByLabel('Комментарий к результатам').fill('Two lessons completed');
  await teacher.getByRole('button', { name: 'Сохранить черновик' }).click();
  await expect(teacher.getByRole('button', { name: 'Опубликовать', exact: true })).toBeVisible();
  await student.goto('/#progress');
  await student.getByLabel('Месяц', { exact: true }).fill('2037-02');
  await expect(student.getByText('Отчёт пока не опубликован.')).toBeVisible();
  await teacher.getByRole('button', { name: 'Опубликовать', exact: true }).click();
  await expect(teacher.getByRole('button', { name: 'Скрыть отчёт' })).toBeVisible();
  await student.reload();
  await student.getByLabel('Месяц', { exact: true }).fill('2037-02');
  await expect(student.getByText('Two lessons completed')).toBeVisible();
  await fits(student);
}
