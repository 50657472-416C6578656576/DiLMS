import { expect, it } from 'vitest';
import { snapshot, type Assignment } from './index';

it('closes the old step on a return without mixing its draft with the main answer', () => {
  const main: Assignment = {
    id: 7,
    lesson_id: 3,
    block_id: 5,
    block_revision_id: 9,
    material_id: 2,
    version: 4,
    kind: 'gap',
    prompt: 'A rainy ___',
    mode: 'homework',
    skill: '',
    status: 'returned',
    priority: false,
    retired: false,
    draft: { type: 'text', value: 'day' },
    draft_cleared: false,
    hint: null,
    due: null,
    options: [],
    attempts: [],
    assets: [],
    adaptation: {
      completed: 0,
      released: 1,
      version: 2,
      explanation: null,
      current: {
        step: 1,
        prompt: 'A cold ___',
        kind: 'gap',
        options: [],
        draft: { type: 'text', value: 'night' },
        draft_cleared: false,
      },
    },
  };
  expect(snapshot(main)).toMatchObject({ editable: true, version: 4, value: main.draft });
  expect(snapshot(main, 1)).toMatchObject({
    editable: false,
    version: 2,
    value: main.adaptation?.current?.draft,
  });
  expect(snapshot({ ...main, status: 'correct' }, 1).editable).toBe(true);
});
