import { expect, it } from 'vitest';
import { checkLocal, options, question } from './drill';

const fast = {
  term: 'fast',
  translation: 'быстрый',
  aliases: ['rapid'],
  definition: 'Moving at high speed',
  examples: ['Breakfast is ready.', 'Fast and fast again.', 'Fast or rapid?', 'A fast train.'],
};
const quick = { ...fast, term: 'quick', aliases: [] };
const slow = { ...fast, term: 'slow', translation: 'медленный', aliases: [] };

it('uses a single whole-word blank with the original example index and rejects definitions that reveal aliases', () => {
  expect(question(fast, 'context', true)).toEqual({ clue: 'A ___ train.', example: 3 });
  expect(question({ ...fast, definition: 'A rapid pace.' }, 'definition', true).clue).toBe('');
  expect(question({ ...fast, term: 'a+b', examples: ['Try a+b today.'] }, 'context', true).clue).toBe(
    'Try ___ today.',
  );
});

it('does not present a synonym as an incorrect choice and accepts alternatives during free practice', () => {
  expect(options(fast, [fast, quick, slow], true)).toEqual(['fast', 'slow']);
  expect(checkLocal(fast, [fast, quick, slow], 'write', true, '  RAPID ')).toEqual({
    correct: true,
    alternative: false,
  });
  expect(checkLocal(fast, [fast, quick, slow], 'write', true, 'quick')).toEqual({
    correct: true,
    alternative: true,
  });
  expect(checkLocal(fast, [fast, quick, slow], 'write', true, 'slow').correct).toBe(false);
  expect(checkLocal(fast, [fast, quick, slow], 'write', false, 'быстрый').correct).toBe(true);
});
