import { api, collect, read, type Read } from './client';
import { useRead } from './queries';

export type Template = Read<'/api/v2/library/items'>['items'][number];
export type TemplateBlock = Template['blocks'][number];

export function useLibrary(enabled = true) {
  return useRead(
    ['library'],
    (signal) =>
      collect((cursor) =>
        read(api.GET('/api/v2/library/items', { signal, params: { query: cursor ? { cursor } : {} } })),
      ),
    undefined,
    enabled,
  );
}
