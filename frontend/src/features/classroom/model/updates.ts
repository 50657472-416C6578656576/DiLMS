import { api, read, type Read } from '../../../shared/api/client';
type Page = Read<'/api/v2/lessons/{lesson_id}/chat'>;
export type Chat = Pick<Page, 'items' | 'cursor'> & { before: number | null };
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
// A deletion can arrive for a message that predates the loaded range. Keep
// its revision, but only move the history boundary on an explicit page read.
export function prependPage(current: Chat | undefined, page: Page): Chat {
  return {
    items: combineMessages(current?.items ?? [], page.items),
    cursor: current?.cursor ?? page.cursor,
    before: page.more ? (page.items[0]?.id ?? null) : null,
  };
}
export async function messages(lesson_id: number, signal: AbortSignal, cached: () => Chat | undefined) {
  const path = { lesson_id };
  const current = cached();
  if (!current) {
    const page = await read(api.GET('/api/v2/lessons/{lesson_id}/chat', { params: { path }, signal }));
    return prependPage(undefined, page);
  }
  let cursor = current.cursor;
  const changes: Chat['items'] = [];
  while (true) {
    const page = await read(
      api.GET('/api/v2/lessons/{lesson_id}/chat', {
        params: { path, query: { after: cursor } },
        signal,
      }),
    );
    changes.push(...page.items);
    if (!page.more || cursor >= page.cursor) {
      // An earlier page might have arrived while we were reading changes.
      const latest = cached() ?? current;
      return { ...latest, items: combineMessages(latest.items, changes), cursor: page.cursor };
    }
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
