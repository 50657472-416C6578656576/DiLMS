import { api, read, type Read } from '../../../shared/api/client';
export type Chat = Read<'/api/v2/lessons/{lesson_id}/chat'>;
export type Board = Read<'/api/v2/lessons/{lesson_id}/board'>;
export type Live = Read<'/api/v2/lessons/{lesson_id}/room'>;
export function combineMessages(current: Chat['items'], incoming: Chat['items']) {
  const rows = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) {
    const previous = rows.get(item.id);
    if (!previous || previous.revision < item.revision) rows.set(item.id, item);
  }
  return Array.from(rows.values()).sort((a, b) => a.id - b.id);
}
export async function messages(lesson_id: number, signal: AbortSignal, current: Chat | undefined) {
  const path = { lesson_id };
  if (!current) return read(api.GET('/api/v2/lessons/{lesson_id}/chat', { params: { path }, signal }));
  let { items, cursor } = current;
  while (true) {
    const page = await read(
      api.GET('/api/v2/lessons/{lesson_id}/chat', {
        params: { path, query: { after: cursor } },
        signal,
      }),
    );
    items = combineMessages(items, page.items);
    if (!page.more || cursor >= page.cursor) return { items, cursor: page.cursor, more: current.more };
    cursor = page.cursor;
  }
}
export function mergeBoard(current: Board | undefined, next: Board) {
  if (!current || next.reset) return next;
  const visible = new Map(current.changes.map((mark) => [mark.id, mark]));
  for (const mark of next.changes) {
    if (mark.kind === 'undo' && typeof mark.payload.target === 'number')
      visible.delete(mark.payload.target);
    else visible.set(mark.id, mark);
  }
  return { ...next, changes: Array.from(visible.values()) };
}
