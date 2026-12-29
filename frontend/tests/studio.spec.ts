import { expect, test, type Page } from '@playwright/test';

async function confirmAction(page: Page) {
  await page
    .getByRole('dialog', { name: 'Подтвердите действие' })
    .getByRole('button', { name: 'Подтвердить' })
    .click();
}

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
    tab.on('dialog', (dialog) => {
      if (tab === student && dialog.message().includes('несохранённые изменения')) void dialog.dismiss();
      else void dialog.accept();
    });
  }
  await page.goto('/');
  await page.getByLabel('Название студии').fill('Синтетическая студия');
  await page.getByLabel('Имя', { exact: true }).fill('Преподаватель');
  await page.getByLabel('Часовой пояс').fill('Europe/Moscow');
  await page.getByLabel('Код настройки').fill(token);
  await page.getByLabel('Логин').fill('test_teacher');
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Создать студию' }).click();
  await page.getByRole('link', { name: 'Ученики' }).click();
  await page.getByLabel('Имя', { exact: true }).fill('Тестовый ученик');
  await page.getByLabel('Часовой пояс').fill('Asia/Almaty');
  const enrolmentPrompts: string[] = [];
  const recordPrompt = (dialog: { type(): string }) => enrolmentPrompts.push(dialog.type());
  page.on('dialog', recordPrompt);
  await page
    .getByRole('dialog', { name: 'Новый ученик' })
    .getByRole('button', { name: 'Добавить ученика' })
    .click();
  await page
    .getByRole('dialog', { name: 'Приглашение ученика' })
    .getByRole('button', { name: 'Создать код' })
    .click();
  page.off('dialog', recordPrompt);
  expect(enrolmentPrompts).toEqual([]);
  const invitation = await page.locator('output').innerText();
  await page.getByRole('button', { name: 'Скрыть', exact: true }).click();
  const first = page.getByRole('textbox', { name: 'Остановились на', exact: true });
  const second = page.getByRole('textbox', { name: 'Повторить', exact: true });
  await first.fill('Track 2');
  await second.fill('Daily activities');
  await expect(page.locator('.auto-note').getByText('Сохранено', { exact: true })).toHaveCount(2);
  await expect(second).toBeFocused();
  await page.reload();
  await expect(first).toHaveValue('Track 2');
  await expect(second).toHaveValue('Daily activities');
  await student.goto('/');
  await fits(student);
  await expect(student.getByRole('button', { name: 'У меня есть приглашение' })).toBeInViewport();
  await student.getByRole('button', { name: 'У меня есть приглашение' }).click();
  await fits(student);
  await student.getByLabel('Код приглашения').fill(invitation);
  await expect(student.getByLabel('Часовой пояс')).toHaveValue('Asia/Almaty');
  await student.getByLabel('Логин').fill('test_pupil');
  await student.getByLabel('Пароль').fill(password);
  await student.getByRole('button', { name: 'Принять приглашение' }).click();
  await expect(student.getByRole('heading', { name: 'Сегодня' })).toBeVisible();
  await fits(student);
  await page.getByRole('navigation').getByText('Календарь').click();
  await page.getByRole('button', { name: 'План на месяц', exact: true }).click();
  await page.getByLabel(/Дата и время/).fill('2037-02-01T10:00');
  await page.getByLabel('Темы по одной на строку').fill('Presentation skills');
  await page.getByRole('button', { name: 'Проверить даты' }).click();
  const confirmSeries = page.getByRole('button', { name: 'Подтвердить серию' });
  await expect(confirmSeries).toBeVisible();
  const goalTrigger = page.getByRole('button', { name: 'Цель месяца', exact: true });
  await goalTrigger.click();
  const goal = page.getByRole('dialog', { name: 'Цель месяца', exact: true });
  await expect(goal.getByLabel('Месяц', { exact: true })).toHaveValue('2037-02');
  await goal.getByRole('textbox', { name: 'Цель месяца' }).fill('Объяснить идею проекта');
  await goal.getByRole('button', { name: 'Сохранить цель' }).click();
  await expect(goal.getByText('Цель сохранена', { exact: true })).toBeVisible();
  await goal.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await expect(goal).toBeHidden();
  await expect(goalTrigger).toBeFocused();
  await expect(page.getByLabel('Темы по одной на строку')).toHaveValue('Presentation skills');
  await student.goto('/#calendar');
  await student.getByLabel('Месяц', { exact: true }).fill('2037-02');
  await expect(student.getByText('Объяснить идею проекта')).toBeVisible();
  await expect(student.getByText('Presentation skills')).toHaveCount(0);
  await fits(student);
  await confirmSeries.click();
  await page.getByRole('link', { name: 'Открыть в календаре' }).click();
  await expect(page.locator('article.entry')).toHaveCount(8);
  await page.getByRole('link', { name: 'Presentation skills' }).click();
  const desktop = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(page.locator('main a[href^="#student/"]')).toContainText('Тестовый ученик');
  const editMeeting = page.getByRole('button', { name: 'Изменить урок', exact: true });
  await editMeeting.click();
  const meeting = page.getByRole('dialog', { name: 'Настройки занятия' });
  await expect(meeting.getByRole('heading', { name: 'Presentation skills' })).toBeVisible();
  await fits(page);
  await page.keyboard.press('Escape');
  await expect(editMeeting).toBeFocused();
  const tools = page.getByRole('button', { name: 'Инструменты', exact: true });
  await tools.click();
  const panel = page.getByRole('dialog', { name: 'Инструменты' });
  const plan = page.getByRole('dialog', { name: 'План урока' });
  const launchPlan = panel.getByRole('button', { name: /План урока/ });
  await launchPlan.click();
  await plan.getByLabel('Грамматика').fill('Questions');
  await plan.getByLabel('Лексика').fill('Technology');
  await plan.getByLabel('Дополнительно').fill('Short role play');
  await page.route('**/api/v2/session', (route) => route.fulfill({ status: 503, json: {} }), {
    times: 1,
  });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const check = page.getByRole('dialog', { name: 'Проверка сеанса' });
  const retrySession = check.getByRole('button', { name: 'Повторить запрос' });
  await expect(retrySession).toBeFocused();
  await expect(page.locator('.session-content dialog[open]')).toHaveCount(2);
  await expect(plan).toBeHidden();
  await expect(panel).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(check).toBeVisible();
  await retrySession.click();
  await expect(check).toHaveCount(0);
  await expect(plan.getByLabel('Дополнительно')).toHaveValue('Short role play');
  await expect(plan.getByLabel('Дополнительно')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Продолжить редактирование' }).click();
  await expect(plan.getByLabel('Грамматика')).toHaveValue('Questions');
  await plan.getByRole('button', { name: 'Сохранить план' }).click();
  await expect(launchPlan).toBeFocused();
  await launchPlan.click();
  await expect(plan.getByLabel('Лексика')).toHaveValue('Technology');
  await expect(plan.getByLabel('Дополнительно')).toHaveValue('Short role play');
  await page.keyboard.press('Escape');
  await panel.getByLabel('Текст блока').fill('The app doesn’t ___ after the update.');
  await page.keyboard.press('Escape');
  await expect(tools).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(page.getByLabel('Текст блока')).toHaveValue('The app doesn’t ___ after the update.');
  await page.getByLabel('Ответы по одному на строку').fill('open');
  await page.getByLabel('Открыть ученику после публикации').check();
  await page.getByRole('button', { name: 'Добавить блок', exact: true }).click();
  await expect(page.locator('article.block')).toHaveCount(1);
  await page.getByRole('button', { name: 'Опубликовать', exact: true }).click();
  await confirmAction(page);
  await expect(page.getByRole('button', { name: 'Снять с публикации' })).toBeVisible();
  await fits(page);
  await page.getByRole('button', { name: 'Словарь', exact: true }).click();
  await page.getByText('Добавить слово', { exact: true }).click();
  await page.getByLabel('Слово или фраза', { exact: true }).fill('context');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Предложения', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Словарь', exact: true }).click();
  await expect(page.getByLabel('Слово или фраза', { exact: true })).toHaveValue('context');
  await page.keyboard.press('Escape');
  const library = page.getByRole('button', { name: 'Библиотека', exact: true });
  await library.click();
  await page.getByText('Сохранить в библиотеку', { exact: true }).click();
  await page.getByLabel('Название шаблона').fill('Short exercises');
  await page.keyboard.press('Escape');
  await library.click();
  await expect(page.getByLabel('Название шаблона')).toHaveValue('Short exercises');
  await page.keyboard.press('Escape');
  const lesson = page.url();
  const previewRequests: string[] = [];
  const previewSockets: string[] = [];
  page.context().once('page', (child) => {
    child.on('websocket', (socket) => previewSockets.push(socket.url()));
    child.on('request', (req) => {
      if (/\/(room|chat|board)$/.test(req.url())) previewRequests.push(req.url());
    });
  });
  const response = page.context().waitForEvent('response', (r) => r.url().endsWith('/preview'));
  const opened = page.waitForEvent('popup');
  await page.getByRole('link', { name: 'Предпросмотр' }).click();
  const previewPage = await opened;
  const preview = await (await response).text();
  await expect(previewPage.getByText('The app doesn’t ___ after the update.')).toBeVisible();
  expect(preview).not.toMatch(/"(call_url|answer_key|private_note|profile_progress)"/);
  expect(previewRequests).toEqual([]);
  expect(previewSockets).toEqual([]);
  await previewPage.close();
  await expect(page).toHaveURL(lesson);
  await library.click();
  await expect(page.getByLabel('Название шаблона')).toHaveValue('Short exercises');
  await page.keyboard.press('Escape');
  await student.goto(lesson);
  await expect(student.getByText('Technology')).toHaveCount(0);
  await student.getByRole('button', { name: 'На потом', exact: true }).click();
  await expect(student.getByRole('status').filter({ hasText: /Сохранено в/ })).toBeVisible();
  const savedDraft = student.waitForResponse(
    (response) => response.request().method() === 'PUT' && response.url().endsWith('/draft'),
  );
  await student.getByLabel('Ваш ответ').fill('opens');
  expect((await savedDraft).status()).toBe(200);
  await expect(
    student
      .locator('article.block')
      .getByRole('status')
      .filter({ hasText: /^Сохранено$/ }),
  ).toBeVisible();
  await student.reload();
  await expect(student.getByLabel('Ваш ответ')).toHaveValue('opens');
  await student.getByLabel('Ваш ответ').fill('open');
  await student.getByRole('button', { name: 'Проверить', exact: true }).click();
  await expect(student.getByText(/Попытка 1 · Верно/)).toBeVisible();
  await fits(student);
  await expect(student.getByText('Только мне', { exact: false })).toHaveCount(0);
  await expect(page).toHaveURL(lesson);
  await liveClass(page, student);
  await homework(page, student);
  await secondLesson(page, student);
  await report(page, student);
  await student.getByRole('link', { name: 'Настройки' }).click();
  await student.getByRole('button', { name: 'Выйти из аккаунта' }).click();
  await expect(student.getByRole('heading', { name: 'Вход в студию' })).toBeVisible();
  expect(errors).toEqual([]);
  await student.close();
});

async function liveClass(teacher: Page, student: Page) {
  await teacher.getByRole('button', { name: 'Открыть класс', exact: true }).click();
  await expect(student.getByText('Класс открыт')).toBeVisible();
  await student.getByRole('button', { name: 'Чат', exact: true }).click();
  await student.getByLabel('Сообщение', { exact: true }).fill('Can we practise this?');
  await student.getByRole('button', { name: 'Отправить', exact: true }).click();
  const updated = teacher.getByRole('img', { name: 'В чате есть изменения' });
  await expect(updated).toBeVisible();
  await teacher.getByRole('button', { name: 'Чат', exact: true }).click();
  await expect(updated).toBeHidden();
  await expect(teacher.getByText('Can we practise this?', { exact: true })).toBeVisible();
  await teacher.getByRole('button', { name: 'Удалить сообщение' }).click();
  await confirmAction(teacher);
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
  await confirmAction(teacher);
  await expect(student.getByText('Класс закрыт')).toBeVisible();
}

async function homework(teacher: Page, student: Page) {
  await teacher.getByText('Дать на дом', { exact: true }).click();
  await teacher.getByLabel('Срок сдачи').fill('2037-02-20');
  await teacher.getByLabel('Главное задание', { exact: true }).check();
  await teacher.getByRole('button', { name: 'Выдать задание' }).click();
  await expect(student.getByText('До отправки ответ виден только вам')).toBeVisible();
  await student.getByRole('navigation').getByRole('link', { name: 'Сегодня' }).click();
  await student.getByRole('link', { name: 'У меня пять минут · главное задание', exact: true }).click();
  await expect(student.getByText('До отправки ответ виден только вам')).toBeVisible();
  await expect(student).toHaveURL(/#work\/\d+\/\d+$/);
  await expect(student.locator('article.block')).toHaveCount(1);
  await expect(student.getByRole('button', { name: 'Чат', exact: true })).toHaveCount(0);
  const files = student.locator('article.block input[type=file]');
  await files.setInputFiles({
    name: 'test.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4'),
  });
  const question = student.waitForEvent('dialog');
  await student.getByRole('link', { name: 'Настройки' }).click();
  expect((await question).message()).toContain('несохранённые изменения');
  await student.getByRole('button', { name: 'Убрать test.pdf' }).click();
  await student.getByLabel('Ваш ответ').fill('PRIVATE_MARKER');
  await expect(student.getByRole('status').filter({ hasText: 'Сохранено' })).toBeVisible();
  const check = teacher.waitForResponse((response) => response.url().endsWith('/room'));
  await teacher.reload();
  expect(await (await check).text()).not.toContain('PRIVATE_MARKER');
  for (const tab of [teacher, student]) {
    const panda = tab.getByRole('button', { name: 'Помахать панде' });
    await expect(panda).toHaveAttribute('data-role', tab === teacher ? 'teacher' : 'student');
    await panda.evaluate((node) => {
      const observer = new MutationObserver(() => {
        if (node.getAttribute('data-action') === 'cheer') node.setAttribute('data-cheered', 'yes');
      });
      observer.observe(node, { attributeFilter: ['data-action'] });
    });
  }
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
  for (const tab of [teacher, student])
    await expect(tab.getByRole('button', { name: 'Помахать панде' })).toHaveAttribute(
      'data-cheered',
      'yes',
    );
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
  await teacher.getByRole('button', { name: 'Библиотека', exact: true }).click();
  await teacher.getByText('Сохранить в библиотеку', { exact: true }).click();
  await teacher.getByLabel('Название шаблона').fill('Unsaved before leaving');
  await teacher.keyboard.press('Escape');
  await teacher.goto('/#calendar/0/0/2037-02');
  await expect(teacher.getByRole('dialog', { name: 'Подтвердите действие' })).toContainText(
    'Покинуть урок',
  );
  await confirmAction(teacher);
  await teacher.getByRole('link', { name: 'Урок 2', exact: true }).click();
  await teacher.getByLabel('Формат', { exact: false }).first().selectOption('open');
  await teacher.getByLabel('Текст блока').fill('Describe the update.');
  await teacher.getByLabel('Открыть ученику после публикации').check();
  await teacher.getByRole('button', { name: 'Добавить блок', exact: true }).click();
  await expect(teacher.locator('article.block')).toHaveCount(1);
  await teacher.getByRole('button', { name: 'Опубликовать', exact: true }).click();
  await confirmAction(teacher);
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
  await expect(teacher.getByText(/Попытка 1 · Ручная проверка/)).toBeVisible();
  await teacher.getByRole('navigation').getByRole('link', { name: 'Проверка' }).click();
  const prompt = 'Describe the update.';
  await expect(teacher.getByRole('region', { name: 'Общая очередь' }).getByText(prompt)).toBeVisible();
  await teacher
    .getByRole('combobox', { name: 'Ученик', exact: true })
    .selectOption({ label: 'Тестовый ученик' });
  const personal = teacher.getByRole('region', { name: 'Работы ученика' }).getByText(prompt);
  await expect(personal).toBeVisible();
  const queueURL = teacher.url();
  await personal.click();
  await expect(teacher).toHaveURL(/#work\/\d+\/\d+$/);
  await expect(teacher.locator('article.block')).toHaveCount(1);
  await expect(teacher.getByRole('button', { name: 'Открыть класс' })).toHaveCount(0);
  await expect(teacher.getByRole('button', { name: 'Подтвердить решение' })).toBeVisible();
  await teacher.getByLabel('Решение', { exact: false }).selectOption('returned');
  await teacher.getByLabel('Пояснение').fill('Add a reason');
  await teacher.getByRole('button', { name: 'Подтвердить решение' }).click();
  await expect(student.getByText('Add a reason', { exact: false })).toBeVisible();
  await expect(student.getByLabel('Ваш ответ')).toHaveValue('It opens now.');
  await teacher.getByRole('link', { name: /К проверке/ }).click();
  await expect(teacher).toHaveURL(queueURL);
  await expect(teacher.getByText(/Всё проверено/)).toBeVisible();
  await teacher.getByRole('button', { name: 'На дом', exact: true }).click();
  await teacher.getByText(prompt).click();
  await expect(teacher.getByText(/Add a reason/)).toBeVisible();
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

  await teacher.getByRole('button', { name: 'Подтвердить решение' }).click();
  await expect(
    student.locator('article.block').getByText('Принято', { exact: true }).first(),
  ).toBeVisible();
  await student.getByRole('navigation').getByRole('link', { name: 'Мои работы' }).click();
  await student.getByRole('button', { name: /Сдано ·/ }).click();
  await student.getByText(prompt).click();
  await expect(student.locator('article.block')).toHaveCount(1);
  await student.getByRole('link', { name: 'Открыть урок' }).click();
  await expect(student).toHaveURL(/#lesson\//);
  await student.goBack();
  await expect(student).toHaveURL(/#work\//);
  await student.reload();
  await student.getByRole('link', { name: /← Мои работы/ }).click();
  await expect(student.getByRole('button', { name: /Сдано ·/ })).toHaveAttribute('aria-pressed', 'true');
}

async function report(teacher: Page, student: Page) {
  await teacher.goto('/#billing');
  await teacher.getByLabel('Стоимость занятия').fill('25.00');
  await teacher.getByLabel('Валюта').fill('EUR');
  await teacher.getByRole('button', { name: 'Сохранить тариф', exact: true }).click();
  await teacher.getByRole('button', { name: 'Скорректировать', exact: true }).click();
  await expect(teacher.getByLabel(/Сумма в EUR/)).toHaveCount(0);
  await teacher.getByLabel('Изменение числа занятий').fill('-1');
  await expect(teacher.getByText('Останется занятий · -1')).toBeVisible();
  await teacher.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await teacher.getByRole('button', { name: 'Закрыть без сохранения' }).click();
  await teacher.getByRole('button', { name: 'Внести оплату', exact: true }).click();
  await teacher.getByLabel('Количество занятий').fill('4');
  await expect(teacher.getByLabel(/Сумма в EUR/)).toHaveValue('100.00');
  await teacher.getByLabel(/Сумма в EUR/).fill('75');
  const entries = '**/students/*/entries';
  await teacher.route(entries, (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
  const discounted = teacher.waitForRequest(entries);
  await teacher.getByRole('button', { name: 'Записать оплату' }).click();
  await expect(teacher.getByRole('button', { name: 'Повторить отправку' })).toBeVisible();
  await teacher.getByRole('button', { name: /По тарифу/ }).click();
  await expect(teacher.getByLabel(/Сумма в EUR/)).toHaveValue('100.00');
  const restored = teacher.waitForRequest(entries);
  await teacher.getByRole('button', { name: 'Записать оплату' }).click();
  expect((await discounted).postDataJSON().amount).toBe('75.00');
  expect((await restored).postDataJSON().amount).toBe('100.00');
  expect((await restored).headers()['idempotency-key']).not.toBe(
    (await discounted).headers()['idempotency-key'],
  );
  await expect(teacher.getByText('Осталось занятий · 4')).toBeVisible();
  await teacher.goto('/#calendar/0/0/2037-02');
  for (const title of ['Presentation skills', 'Урок 2']) {
    const entry = teacher
      .locator('article.entry')
      .filter({ has: teacher.getByRole('link', { name: title, exact: true }) });
    await entry.getByRole('button', { name: 'Изменить', exact: true }).click();
    const edit = teacher.getByRole('dialog', { name: 'Настройки занятия' });
    await edit.getByLabel('Статус').selectOption('completed');
    await edit.getByRole('button', { name: 'Изменить встречу' }).click();
    await expect(edit).toBeHidden();
    await expect(entry.locator('small').filter({ hasText: 'Проведено' })).toBeVisible();
  }
  await teacher.goto('/#billing');
  await expect(teacher.getByText('Осталось занятий · 2')).toBeVisible();
  await teacher.goto('/#progress');
  await teacher.getByRole('button', { name: 'Посмотреть ответы за месяц' }).click();
  await teacher.getByLabel('Баллы из 100').fill('91');
  const grade = teacher.waitForResponse(
    (response) => response.request().method() === 'PUT' && response.url().endsWith('/grade'),
  );
  await teacher.getByRole('button', { name: 'Поставить оценку' }).click();
  expect((await grade).status()).toBe(200);
  await expect(teacher.getByText('91 из 100', { exact: true }).first()).toBeVisible();
  await student.goto('/#progress');
  await student.getByRole('button', { name: 'Посмотреть ответы за месяц' }).click();
  await expect(student.getByText('91 из 100', { exact: true }).first()).toBeVisible();
  await expect(student.getByLabel('Баллы из 100')).toHaveCount(0);
  await fits(student);
  await teacher.getByLabel('Месяц', { exact: true }).fill('2037-02');
  await expect(teacher.getByText('Проведено · 2')).toBeVisible();
  await expect(teacher.getByText('2 ч 0 мин')).toBeVisible();
  await teacher.getByLabel('Комментарий к результатам').fill('Two lessons completed');
  await expect(teacher.getByRole('button', { name: 'Сохранить черновик' })).toHaveCount(0);
  const preview = teacher.getByRole('button', { name: 'Предпросмотр отчёта' });
  await expect(preview).toBeEnabled();
  await teacher.getByLabel('Комментарий к результатам').fill('Two lessons completed, well done!');
  await expect(preview).toBeDisabled();
  await expect(teacher.getByRole('button', { name: 'Опубликовать', exact: true })).toHaveCount(0);
  await teacher.getByLabel('Комментарий к результатам').blur();
  await expect(preview).toBeEnabled();
  await preview.click();
  await expect(teacher.getByText('Two lessons completed, well done!')).toBeVisible();
  await student.goto('/#progress');
  await student.getByLabel('Месяц', { exact: true }).fill('2037-02');
  await expect(student.getByText('Отчёт пока не опубликован.')).toBeVisible();
  await teacher.getByRole('button', { name: 'Опубликовать', exact: true }).click();
  await expect(teacher.getByRole('button', { name: 'Скрыть отчёт' })).toBeVisible();
  await student.reload();
  await student.getByLabel('Месяц', { exact: true }).fill('2037-02');
  await expect(student.getByText('Two lessons completed, well done!')).toBeVisible();
  await fits(student);
}
