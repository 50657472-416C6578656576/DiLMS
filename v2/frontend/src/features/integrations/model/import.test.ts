import { expect, it } from 'vitest';
import { imported } from './import';
it('accepts teaching data only and drops unsolicited publishing and access commands', () => {
  const input = {
    title: 'Урок',
    lesson_id: 123,
    publish: true,
    read_answers: true,
    blocks: [{ kind: 'text', prompt: 'Пример', answer_key: ['x'] }],
  };
  expect(imported(JSON.stringify(input))).toEqual({
    title: 'Урок',
    mode: 'lesson',
    due: null,
    blocks: [{ kind: 'text', prompt: 'Пример', hint: '', choices: [], accepted: [] }],
  });
  expect(() => imported('{"title":"Урок","blocks":[{"kind":"other","prompt":"example"}]}')).toThrow();
});
