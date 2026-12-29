// Run only on the two local playgrounds, with synthetic fixtures and distinct demo passwords.
import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const demos = [
  ['V1', process.env.V1_PORT ?? '5180', process.env.V1_PASSWORD_FILE],
  ['V2', process.env.V2_PORT ?? '5184', process.env.V2_PASSWORD_FILE],
];
const output = process.env.UX_OUTPUT || '../work/section-comparison';
const common = [
  ['Сегодня', 'today'],
  ['Расписание', 'calendar'],
  ['Работы', 'work', 'works'],
  ['Урок', 'lesson/1'],
  ['Настройки', 'settings'],
];
const routes = {
  teacher: [
    ...common,
    ['Ученики', 'students'],
    ['Карточка', 'student/1'],
    ['Черновики', 'drafts'],
    ['Библиотека', 'library'],
    ['Как видит ученик', 'preview/1'],
    ['Словарь', 'vocabulary/1', 'words/1'],
    ['Прогресс', 'progress/1'],
    ['Оплаты', 'billing', 'billing/1'],
    ['На потом', 'bookmarks/1'],
    ['Подключения', null, 'connections'],
    ['Уведомления', 'today', 'today', 'Уведомления'],
    ['Новое занятие', 'today', 'today', 'Новое занятие'],
    ['План на месяц', 'today', 'today', 'План на месяц'],
    ['Сводка оплат', 'billing', 'today', null, 'Сводка оплат'],
    ['Вход', 'login'],
    ['Цель месяца', 'today', 'today', 'План на месяц', ['План на месяц', 'Цель месяца']],
  ],
  student: [
    ...common,
    ['Практика', 'practice'],
    ['Словарь', 'vocabulary', 'words'],
    ['Пять минут', 'vocabulary/quick', 'quick'],
    ['Прогресс', 'progress/1', 'progress'],
    ['На потом', 'bookmarks'],
    ['Уведомления', 'today', 'today', 'Уведомления'],
  ],
  admin: [
    ['Студия', 'today'],
    ['Из чата', 'drafts'],
    ['Подключения', null, 'connections'],
    ['Смена пароля', null, 'settings'],
  ],
};
const roles = { teacher: 'Преподаватель', student: 'Ученик', admin: 'Администратор' };
if (demos.some(([, port, file]) => !/^\d{2,5}$/.test(port) || !file))
  throw Error('Provide local playground V1_PASSWORD_FILE, V2_PASSWORD_FILE and numeric ports');
const widths = [360, 1366];
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.V2_CHROMIUM_PATH,
  args: ['--host-resolver-rules=MAP *.localhost 127.0.0.1'],
});
const results = [];
async function capture(role, index) {
  const [version, port, file] = demos[index];
  const base = 'http://' + role + '.localhost:' + port;
  const page = await browser.newPage({ locale: 'ru-RU', serviceWorkers: 'block' });
  page.setDefaultTimeout(7500);
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
  );
  await page.goto(base);
  const login = page.locator('input[name=username]');
  async function snapshot(i, title, width) {
    await page.setViewportSize({ width, height: 850 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(175);
    await page.waitForFunction(() => !document.body.innerText.includes('Загружаем'));
    const filename = [role, i, width, version].join('-') + '.png';
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    await page.screenshot({ path: join(output, filename), animations: 'disabled' });
    results.push({ role, i, version, width, filename, overflow });
    if (overflow) console.warn('overflow', role, version, width, title);
  }
  await login.waitFor();
  const entry = routes[role].findIndex(([, hash]) => hash === 'login');
  if (entry >= 0) for (const width of widths) await snapshot(entry, 'Вход', width);
  await login.fill(role);
  await page
    .locator('input[type=password]')
    .first()
    .fill((await readFile(file, 'utf8')).trim());
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await login.waitFor({ state: 'detached' });
  await page.locator('h1').first().waitFor();
  for (const [i, [title, v1, v2 = v1, action, modernAction = action]] of routes[role].entries()) {
    const hash = index ? v2 : v1;
    const trigger = index ? modernAction : action;
    const buttons = trigger ? [trigger].flat() : [];
    if (!hash || hash === 'login') continue;
    await page.goto(base + '/#' + hash);
    // Hash-only navigation can inherit networkidle and focus from the previous screen.
    await page.reload();
    await page.waitForLoadState('networkidle');
    if (new URL(page.url()).hash !== '#' + hash)
      throw Error([role, version, title, 'redirected'].join(' '));
    for (const width of widths) {
      await page.setViewportSize({ width, height: 850 });
      await page.evaluate(() => window.scrollTo(0, 0));
      for (const name of buttons) {
        await page.getByRole('button', { name, exact: true }).first().click();
        await page.getByRole('dialog').last().waitFor();
      }
      await snapshot(i, title, width);
      for (let depth = buttons.length; depth > 0; depth--) {
        await page.keyboard.press('Escape');
        await page
          .locator('dialog[open], [role="dialog"]:visible')
          .nth(depth - 1)
          .waitFor({ state: 'hidden' });
      }
    }
  }
  await page.close();
}
try {
  for (const role of Object.keys(routes)) await Promise.all([capture(role, 0), capture(role, 1)]);
} finally {
  await browser.close();
}
let html =
  '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>DiLMS · V1 и V2</title><style>body{background:#f5f4ed;color:#173b34;font:16px system-ui;margin:auto;max-width:1800px;padding:1rem}nav{display:flex;gap:1em;flex-wrap:wrap}a{color:inherit}section{display:flex;gap:1.5%;align-items:flex-start}figure{margin:0;width:49%}img{width:100%;height:auto;border-radius:10px}figcaption{padding:10px 0}article{padding:1rem 0;border-bottom:1px solid #ccd8cd} [data-size="360"]{max-width:744px} @media(max-width:700px){section{display:block}figure{width:100%}}</style><h1>DiLMS · V1 и V2</h1><p>Первый экран на вымышленных данных. Нажмите на снимок, чтобы открыть его в полном размере.</p>';
for (const [role, pages] of Object.entries(routes)) {
  html +=
    '<h2 id="' +
    role +
    '">' +
    roles[role] +
    '</h2><nav>' +
    pages.map(([name], i) => '<a href="#' + role + i + '">' + name + '</a>').join('') +
    '</nav>';
}
for (const [role, pages] of Object.entries(routes)) {
  for (const [i, [title]] of pages.entries()) {
    html +=
      '<article id="' +
      role +
      i +
      '"><a href="#' +
      role +
      '">' +
      roles[role] +
      ' ↑</a><h2>' +
      title +
      '</h2>';
    for (const width of widths) {
      html += '<section data-size="' + width + '">';
      for (const { version, filename, overflow } of results
        .filter((r) => r.role === role && r.i === i && r.width === width)
        .sort((a, b) => a.version.localeCompare(b.version))) {
        html +=
          '<figure><figcaption>' +
          version +
          ' · ' +
          width +
          ' px' +
          (overflow ? ' · выход за границы' : '') +
          '</figcaption><a href="' +
          filename +
          '"><img loading="lazy" alt="' +
          title +
          ' · ' +
          version +
          '" src="' +
          filename +
          '"></a></figure>';
      }
      html += '</section>';
    }
    html += '</article>';
  }
}
await writeFile(join(output, 'index.html'), html + '</html>');
console.log(results.length + ' screenshots. ' + join(output, 'index.html'));
if (results.some((r) => r.version === 'V2' && r.overflow)) process.exitCode = 1;
