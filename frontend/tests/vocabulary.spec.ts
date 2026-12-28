import { expect, test } from '@playwright/test';
import { teacher, enroll } from './fixtures';

test('mobile vocabulary examples and a five-word review keep the sixth word due', async ({
  page,
  browser,
  baseURL,
}) => {
  const post = await teacher(page);
  const student = await browser.newPage({
    ...(baseURL ? { baseURL } : {}),
    viewport: { width: 360, height: 800 },
  });
  const id = await enroll(post, student);
  await student.goto('/#words');
  await student.getByText('Добавить слово', { exact: true }).click();
  await student.getByLabel('Слово или фраза', { exact: true }).fill('bridge');
  await student.getByLabel('Перевод', { exact: true }).fill('мост');
  await student.getByLabel('Примеры по одному на строку').fill('Cross the bridge.\nThe bridge is open.');
  await student.getByRole('button', { name: 'Добавить', exact: true }).click();
  await expect(student.getByRole('heading', { name: 'bridge', exact: true })).toBeVisible();
  await page.goto('/#words/' + id);
  await expect(page.getByText('The bridge is open.', { exact: true })).toBeVisible();
  await expect(page.getByText('Cross the bridge.', { exact: true })).toBeVisible();
  const terms = ['bridge', 'rain', 'storm', 'sun', 'snow', 'wind'];
  for (const term of terms.slice(1))
    await post('students/' + id + '/vocabulary', { term, translation: 'Пример ' + term });
  await student.goto('/#today');
  await student.getByRole('link', { name: /У меня пять минут/ }).click();
  for (const term of terms.slice(0, 5)) {
    await student.getByLabel('Ваш ответ').fill(term);
    await student.getByRole('button', { name: 'Проверить', exact: true }).click();
    await expect(
      student.getByRole('status').filter({ hasText: 'Верно · ' + term + ' —' }),
    ).toBeVisible();
  }
  await expect(student.getByText('Повторение завершено. Слов пройдено · 5.')).toBeVisible();
  await student.getByRole('link', { name: 'Перейти в словарь' }).click();
  await student.getByRole('button', { name: 'Повторить слова' }).click();
  await expect(student.getByRole('dialog', { name: 'Тренировка слов' })).toBeVisible();
  await expect(student.locator('p.phrase').filter({ hasText: 'Пример wind' })).toBeVisible();
  await student.keyboard.press('Escape');
  await student.getByRole('button', { name: 'Статистика', exact: true }).click();
  const report = student.getByRole('dialog', { name: 'Статистика слов' });
  await expect(report.getByText('5 из 5')).toBeVisible();
  await expect(report.getByText('bridge', { exact: true })).toBeVisible();
  await student.close();
});
