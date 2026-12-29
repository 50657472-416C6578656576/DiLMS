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
  await student.addInitScript(() => {
    let ready = false;
    const voice = { lang: 'en-GB', localService: true };
    const engine = Object.assign(new EventTarget(), {
      getVoices() {
        if (ready) return [voice];
        window.setTimeout(() => {
          ready = true;
          engine.dispatchEvent(new Event('voiceschanged'));
        }, 100);
        return [];
      },
      speak(speech: SpeechSynthesisUtterance) {
        if (speech.voice === voice) document.body.dataset.spoken = speech.text;
        speech.dispatchEvent(new Event('end'));
      },
      cancel() {},
    });
    class LocalSpeech extends EventTarget {
      constructor(readonly text: string) {
        super();
        this.addEventListener('end', () => this.onend?.());
      }
      onend?: () => void;
    }
    Object.defineProperty(window, 'speechSynthesis', { value: engine });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: LocalSpeech });
  });
  await student.goto('/#words');
  await student.getByText('Добавить слово', { exact: true }).click();
  await student.getByLabel('Слово или фраза', { exact: true }).fill('bridge');
  await student.getByLabel('Перевод', { exact: true }).fill('мост');
  await student.getByText('Примеры', { exact: true }).click();
  await student.getByLabel('Примеры по одному на строку').fill('Cross the bridge.\nThe bridge is open.');
  await student.getByRole('button', { name: 'Добавить', exact: true }).click();
  await expect(student.getByRole('heading', { name: 'bridge', exact: true })).toBeVisible();
  const external: unknown[] = [];
  await student.route('**/api/v2/lexicon/lookups', (route) => {
    const body = route.request().postDataJSON();
    if (!body.external) return route.continue();
    external.push(body);
    return route.fulfill({
      json: {
        items: [
          {
            ...body,
            source: 'Free Dictionary API',
            translation: '',
            phonetic: '',
            definition: 'A bridge spans a gap.',
            example: '',
          },
        ],
      },
    });
  });
  await expect(student.getByText('Новых · 1', { exact: true })).toBeVisible();
  const entry = student.getByRole('article', { name: 'bridge', exact: true });
  await entry.getByRole('button', { name: 'Озвучить «bridge»' }).click();
  await expect(student.locator('body')).toHaveAttribute('data-spoken', 'bridge');
  await expect(entry.getByText(/английск.*голос/)).toHaveCount(0);
  await entry.getByRole('button', { name: 'Словарная справка' }).click();
  await expect(entry.getByText(/Искать во внешнем словаре/)).toBeVisible();
  expect(external).toEqual([]);
  await entry.getByRole('button', { name: 'Искать во внешнем словаре' }).click();
  await expect(entry.getByText('A bridge spans a gap.')).toBeVisible();
  expect(external).toEqual([{ term: 'bridge', external: true }]);
  await page.goto('/#words/' + id);
  await expect(page.getByText('Новых · 1', { exact: true })).toBeVisible();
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

test('a pupil can jot down a word on mobile and finish its translation before training', async ({
  page,
  browser,
  baseURL,
}) => {
  const post = await teacher(page);
  const pupil = await browser.newPage({
    ...(baseURL ? { baseURL } : {}),
    viewport: { width: 360, height: 800 },
  });
  await enroll(post, pupil);
  await pupil.goto('/#words');
  await pupil.getByText('Добавить слово', { exact: true }).click();
  await pupil.getByLabel('Слово или фраза', { exact: true }).fill('notebook');
  await pupil.getByRole('button', { name: 'Добавить', exact: true }).click();
  const entry = pupil.getByRole('article', { name: 'notebook', exact: true });
  await expect(entry.getByText('Добавьте перевод, чтобы повторять слово.')).toBeVisible();
  await expect(pupil.getByRole('button', { name: 'Свободная тренировка' })).toBeDisabled();
  await pupil.reload();
  await entry.getByRole('button', { name: 'Изменить слово' }).click();
  await entry.getByLabel('Перевод', { exact: true }).fill('тетрадь');
  await entry.getByRole('button', { name: 'Сохранить изменения' }).click();
  await expect(entry.getByText('тетрадь', { exact: true })).toBeVisible();
  await expect(pupil.getByText('Новых · 1', { exact: true })).toBeVisible();
  await expect(pupil.getByRole('button', { name: 'Свободная тренировка' })).toBeEnabled();
  await pupil.close();
});
