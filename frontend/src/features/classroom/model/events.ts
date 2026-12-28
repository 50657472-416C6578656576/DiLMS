import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAccount, useScope } from '../../../shared/api/queries';
import { api, read } from '../../../shared/api/client';

export function roomSignal(data: unknown) {
  if (typeof data !== 'string' || data.length > 128) return;
  try {
    const event: unknown = JSON.parse(data);
    if (!event || typeof event !== 'object' || Object.keys(event).length !== 1 || !('type' in event))
      return;
    const type = event.type;
    if (type === 'ready' || type === 'changed' || type === 'board' || type === 'chat') return type;
  } catch {
    return;
  }
  return undefined;
}
export const socketUrl = (path: string) =>
  (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws/v2/' + path;

export function useEvents(id: number, enabled: boolean) {
  const [connected, setConnected] = useState(false);
  const [chatRevision, setChatRevision] = useState(0);
  const client = useQueryClient();
  const scope = useScope();
  const user = useAccount();
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let channel: WebSocket | undefined;
    let retry: number | undefined;
    let attempts = 0;
    const pending = new Set<string>();
    const repeat = new Set<string>();
    const sync = async (kind = 'room') => {
      if (disposed || document.hidden || !navigator.onLine) return;
      if (pending.has(kind)) {
        repeat.add(kind);
        return;
      }
      pending.add(kind);
      do {
        repeat.delete(kind);
        const queryKey = [...scope, 'lesson', id, kind];
        // A request from before ready/changed may contain a stale snapshot.
        const reading = client.isFetching({ queryKey });
        await client.invalidateQueries({ queryKey }, { cancelRefetch: false });
        if (reading && client.isFetching({ queryKey }) === 0) repeat.add(kind);
      } while (!disposed && repeat.has(kind));
      pending.delete(kind);
    };
    const reopen = () => {
      if (disposed) return;
      setConnected(false);
      retry = window.setTimeout(
        () => void open(),
        Math.min(30, 2 ** attempts++) * (900 + Math.random() * 200),
      );
    };
    async function open() {
      if (disposed) return;
      if (!navigator.onLine || document.hidden) {
        reopen();
        return;
      }
      if (attempts) {
        try {
          const me = await read(api.GET('/api/v2/me'));
          if (me.id !== user.id || me.role !== user.role) {
            window.dispatchEvent(new Event('session-ended'));
            return;
          }
          await sync();
          if (disposed) return;
        } catch {
          reopen();
          return;
        }
      }
      channel = new WebSocket(socketUrl('rooms/' + id));
      channel.onmessage = (event) => {
        const type = roomSignal(event.data);
        if (disposed || !type) return;
        if (type === 'chat') setChatRevision((n) => n + 1);
        if (type === 'ready') {
          attempts = 0;
          setConnected(true);
        }
        void sync(type === 'changed' || type === 'ready' ? 'room' : type);
      };
      channel.onclose = (event) => {
        if (disposed) return;
        if (event.code === 4403) {
          setConnected(false);
          void sync();
          return;
        }
        reopen();
      };
    }
    void open();
    return () => {
      disposed = true;
      clearTimeout(retry);
      channel?.close();
    };
  }, [enabled, id, user.id, user.role, client, scope[0]]);
  return { connected, chatRevision };
}
