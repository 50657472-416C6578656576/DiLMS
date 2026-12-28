import { expect, it } from 'vitest';
import { instruction } from './setupInstruction';

it('stops in the demo or without HTTPS OAuth and separates OpenAI access limits', () => {
  expect(instruction).toMatch(
    /Локальная демостудия.*любом порту.*teacher\.localhost:5174.*OAuth по HTTPS.*на примере в DiLMS без реальных ключей.*рабочую V2/,
  );
  expect(instruction).toMatch(/прав OpenAI.*доступное пространство.*импорт JSON без ключа/);
  expect(instruction).not.toMatch(/администратор/iu);
});

it('offers a public URL and an online tunnel before creating a personal tunnel', () => {
  expect(instruction).toMatch(/Server URL.*Ключ не нужен.*«В сети».*без нового ключа/);
  expect(instruction.indexOf('Server URL')).toBeLessThan(instruction.indexOf('Добавить туннель'));
  expect(instruction).toContain('остановись до создания туннеля и ключа');
  expect(instruction).toMatch(
    /сверь его Server URL или Tunnel ID.*Только при совпадении.*оставь его без изменений/,
  );
  expect(instruction).toContain('аккаунт преподавателя и адрес ресурса');
});

it('checks the workspace binding and separates tunnel creation rights from the project key', () => {
  expect(instruction).toMatch(/По умолчанию.*«Личное».*«Пространство команды»/);
  expect(instruction).toMatch(/личную организацию того же аккаунта.*Для команды.*организацию.*права/);
  expect(instruction).toMatch(/добавь .*ChatGPT workspace.*проверь.*Platform organization недостаточно/);
  expect(instruction).toMatch(/создания туннеля нужны Tunnels Read \+ Manage/);
  expect(instruction).toMatch(
    /той же личной или командной организации.*ограниченный ключ проекта .*только с Tunnels Read \+ Use/,
  );
  expect(instruction).toContain('только в поле «Ключ проекта OpenAI» в DiLMS');
});

it('leaves secrets and consent to the teacher and verifies only the drafts grant', () => {
  expect(instruction).toMatch(/передай мне управление.*ввода ключа.*подтверждения/iu);
  expect(instruction).toMatch(/Не проси и не считывай логины.*ключи.*токены/);
  expect(instruction).toMatch(/OAuth → CIMD.*Default scopes.*Base scopes.*только drafts/);
  expect(instruction).toContain('«Только черновики»');
  expect(instruction).toContain(
    '@DiLMS вызови только get_workspace без аргументов. Покажи только role и permissions.',
  );
  expect(instruction).toContain('role = teacher и permissions = ["drafts"]');
});
