import { expect, it } from 'vitest';
import { tableRows } from './table';
it('displays migrated rows, preserves unsupported text and handles new tables', () => {
  expect(tableRows('Caption', [{ text: '["a","b"]' }, { text: '["<b>x</b>","c"]' }])).toEqual([
    ['a', 'b'],
    ['<b>x</b>', 'c'],
  ]);
  expect(tableRows('Caption', [{ text: 'invalid' }])).toEqual([['invalid']]);
  expect(tableRows('a|b\nc|d', [])).toEqual([
    ['a', 'b'],
    ['c', 'd'],
  ]);
});
