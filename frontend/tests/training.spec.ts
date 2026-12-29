import { expect, test } from '@playwright/test';
import { actor, createLesson, enroll, field, identifier, teacher } from './fixtures';

test('a lost success and reconnect keep the round and count a retry once', async ({
  page,
  browser,
  baseURL,
}) => {
  if (!baseURL) throw Error('Run against the isolated browser studio');
  const post = await teacher(page);
  const pupil = await browser.newPage({ baseURL, viewport: { width: 360, height: 800 } });
  const student = await enroll(post, pupil);
  const lesson = await createLesson(post, student, 9, '2039-03-21T11:00:00+03:00');
  const submit = await actor(pupil);
  const room = await pupil.request.get('/api/v2/lessons/' + lesson + '/room');
  expect(room.ok()).toBe(true);
  const blocks: unknown[] = (await room.json()).blocks;
  expect(blocks).toHaveLength(9);
  for (const block of blocks) {
    if (!block || typeof block !== 'object' || !('assignment' in block)) throw Error('Missing work');
    const work = block.assignment;
    await submit('assignments/' + identifier(work) + '/attempts', {
      expected_version: field(work, 'version', 'number'),
      answer: { type: 'text', value: 'word' },
    });
  }
  await pupil.goto('/#lesson/' + lesson);
  const navigation = pupil.getByRole('navigation', { name: 'Блоки урока' });
  const first = pupil.locator('article.block').first();
  await expect(first).toBeVisible();
  for (const width of [860, 360]) {
    await pupil.setViewportSize({ width, height: 800 });
    await pupil.evaluate(() => window.scrollTo(0, 0));
    const top = await first.evaluate((element) => element.getBoundingClientRect().top);
    expect(
      await navigation.evaluate((element) => element.getBoundingClientRect().bottom),
    ).toBeLessThanOrEqual(top);
    await pupil.locator('article.block').nth(4).scrollIntoViewIfNeeded();
    await expect(navigation).toBeInViewport({ ratio: 1 });
  }
  await pupil.getByRole('link', { name: '← Уроки' }).click();
  await expect(pupil.getByRole('button', { name: '21 марта, занятий 1' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(pupil.getByLabel('Месяц', { exact: true })).toHaveValue('2039-03');
  const path = '/api/v2/students/' + student + '/independent';
  const attempts = '/api/v2/independent/attempts';
  const keys: string[] = [];
  await pupil.route('**' + attempts, async (route) => {
    keys.push(route.request().headers()['idempotency-key'] ?? '');
    if (keys.length > 1) return route.continue();
    const committed = await route.fetch();
    expect(committed.status()).toBe(201);
    await committed.dispose();
    await route.abort('failed');
  });
  await pupil.goto('/#works');
  await pupil.getByRole('link', { name: 'Практика', exact: true }).click();
  const inputs = pupil.getByLabel('Ваш ответ');
  await expect(inputs).toHaveCount(5);
  const prompts = pupil.locator('form .phrase');
  const order = await prompts.allTextContents();
  expect(order).toHaveLength(5);
  const check = pupil.getByRole('button', { name: 'Проверить себя' }).first();
  await inputs.first().fill('word');
  await check.click();
  await expect(pupil.getByRole('alert')).toBeVisible();
  const revalidated = pupil.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === path && url.searchParams.getAll('selection').length === 5;
  });
  await pupil.evaluate(() => window.dispatchEvent(new Event('online')));
  expect((await revalidated).ok()).toBe(true);
  const summary = pupil.getByText('Верно · 1 из 1. С подсказкой · 0.');
  await expect(summary).toBeVisible();
  await expect(inputs.first()).toHaveValue('word');
  expect(await prompts.allTextContents()).toEqual(order);
  const confirmed = pupil.waitForResponse((res) => new URL(res.url()).pathname === attempts);
  await pupil.getByRole('button', { name: 'Повторить отправку' }).click();
  expect((await confirmed).status()).toBe(201);
  await expect(pupil.getByText('Верно', { exact: true })).toBeVisible();
  await expect(summary).toBeVisible();
  expect(keys[0]).toBeTruthy();
  expect(keys).toEqual([keys[0], keys[0]]);
  expect((await (await pupil.request.get(path)).json()).history.total).toBe(1);
  await pupil.getByRole('button', { name: 'Ответить ещё раз' }).click();
  await expect(inputs.first()).toHaveValue('word');
  await check.click();
  await expect(pupil.getByText('Верно · 2 из 2. С подсказкой · 0.')).toBeVisible();
  expect(keys).toHaveLength(3);
  expect(keys[2]).toBeTruthy();
  expect(keys[2]).not.toBe(keys[0]);
  await pupil.close();
});
