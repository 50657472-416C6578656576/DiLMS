import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { RequestError } from '../../../shared/api/client';
import { Editor, type Command } from './editor';

const base = { version: 6, value: 'first', editable: true, receipts: [] };
const channels = () => ({
  write: vi.fn(async (command: Command<string>) => ({ version: command.version + 1, editable: true })),
  check: vi.fn(async () => ({ ...base, receipts: Array<string>() })),
  saved: vi.fn(),
  denied: vi.fn(),
});
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
it('debounces text, saves the new base and shares a double submission', async () => {
  const io = channels();
  const editor = new Editor(base, io);
  editor.edit('second');
  await vi.advanceTimersByTimeAsync(290);
  expect(io.write).not.toHaveBeenCalled();
  editor.edit('third');
  const submitting = editor.submit();
  expect(editor.submit()).toBe(submitting);
  await submitting;
  expect(io.write.mock.calls.map(([x]) => [x.kind, x.version, x.value])).toEqual([
    ['draft', 6, 'third'],
    ['attempt', 7, 'third'],
  ]);
  expect(editor.view().unsaved).toBe(false);
});
it('keeps sending continuous text within 650ms and preserves subsequent input', async () => {
  const io = channels();
  const editor = new Editor(base, io);
  let release = () => {};
  io.write.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ version: 7, editable: true });
      }),
  );
  for (const word of ['A', 'AB', 'ABC']) {
    editor.edit(word);
    await vi.advanceTimersByTimeAsync(250);
  }
  expect(io.write).toHaveBeenCalledTimes(1);
  editor.edit('ABCD');
  release();
  await editor.flush();
  expect(io.write.mock.calls[1]?.[0]).toMatchObject({ version: 7, value: 'ABCD' });
});
it('resends an ambiguous attempt with the original UUID, version and attachments', async () => {
  const io = channels();
  io.write.mockRejectedValueOnce(new TypeError());
  const editor = new Editor(base, io);
  editor.attach([new File(['test'], 'test.pdf')]);
  await editor.submit();
  expect(editor.view().phase).toBe('unknown');
  await editor.retry();
  expect(io.write.mock.calls[1]?.[0]).toBe(io.write.mock.calls[0]?.[0]);
  expect(editor.view().files).toEqual([]);
});
it('recognizes a receipt after disconnect without sending twice', async () => {
  const io = channels();
  io.write.mockRejectedValueOnce(new TypeError());
  io.check.mockImplementation(async () => ({
    ...base,
    version: 7,
    editable: false,
    receipts: [io.write.mock.calls[0]?.[0].key ?? ''],
  }));
  const editor = new Editor(base, io);
  await editor.submit();
  expect(editor.view().phase).toBe('closed');
  expect(io.write).toHaveBeenCalledTimes(1);
});
it('requires explicit choice on conflict and never silently rebases', async () => {
  const io = channels();
  io.write.mockRejectedValueOnce(new RequestError(409, 'version_conflict', 'Конфликт'));
  io.check.mockResolvedValue({ ...base, version: 9, value: 'new' });
  const editor = new Editor(base, io);
  editor.edit('mine');
  await editor.flush();
  expect(editor.view()).toMatchObject({ value: 'mine', phase: 'conflict', other: { value: 'new' } });
  await editor.submit();
  expect(io.write).toHaveBeenCalledTimes(1);
  editor.resolve(true);
  await editor.flush();
  expect(io.write.mock.calls[1]?.[0]).toMatchObject({ version: 9, value: 'mine' });
});
it('saves edits made during an uncertain attempt using its own confirmed version', async () => {
  const io = channels();
  io.write.mockRejectedValueOnce(new TypeError());
  const editor = new Editor(base, io);
  editor.attach([new File(['first'], 'old.pdf')]);
  await editor.submit();
  editor.edit('correction');
  editor.attach([new File(['second'], 'new.pdf')]);
  io.check.mockResolvedValue({ ...base, version: 7, receipts: [io.write.mock.calls[0]?.[0].key ?? ''] });
  await editor.retry(false);
  expect(io.write.mock.calls[1]?.[0]).toMatchObject({ kind: 'draft', version: 7, value: 'correction' });
  expect(editor.view().files[0]?.name).toBe('new.pdf');
  expect(await editor.confirmedVersion()).toBe(8);
});
it('keeps new input for comparison when a second tab follows a recovered attempt', async () => {
  const io = channels();
  io.write.mockRejectedValueOnce(new TypeError());
  const editor = new Editor(base, io);
  await editor.submit();
  editor.edit('mine');
  await editor.retry(false);
  expect(io.write).toHaveBeenCalledTimes(1);
  io.check.mockResolvedValue({
    ...base,
    version: 8,
    value: 'other',
    receipts: [io.write.mock.calls[0]?.[0].key ?? ''],
  });
  await editor.retry(false);
  expect(editor.view()).toMatchObject({
    phase: 'conflict',
    value: 'mine',
    other: { version: 8, value: 'other' },
  });
  expect(io.write).toHaveBeenCalledTimes(1);
  await expect(editor.confirmedVersion()).rejects.toMatchObject({ code: 'draft.pending' });
});
it('flushes the current answer before asking for a hint', async () => {
  const io = channels();
  const editor = new Editor(base, io);
  editor.edit('new');
  expect(await editor.confirmedVersion()).toBe(7);
  expect(io.write.mock.calls[0]?.[0]).toMatchObject({ kind: 'draft', version: 6, value: 'new' });
});
