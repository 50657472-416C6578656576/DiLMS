import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api";
import type { Room } from "../types";
import { errorText, type Load, type Command } from "./common";
// Every event is only an invalidation. The server chooses all fields for this view.
export function useRoom(
  lessonId: number,
  preview: boolean,
  onRefresh: () => Promise<void>,
) {
  const [room, setRoom] = useState<Room>();
  const [error, setError] = useState("");
  const [sync, setSync] = useState({ board: 0, chat: 0, incoming: 0 });
  const [connected, setConnected] = useState(false);
  const [offline, setOffline] = useState(!navigator.onLine);
  const readGeneration = useRef(0);
  const reading = useRef<ReturnType<Load> | null>(null);
  const queued = useRef(false);
  const lastTasks = useRef<string | undefined>(undefined);
  const pending = useRef(0);
  const stale = useRef(false);
  const mounted = useRef(false);
  const onChange = useRef(onRefresh);
  useEffect(() => {
    onChange.current = onRefresh;
  }, [onRefresh]);
  const route = (preview ? "preview/" : "room/") + lessonId;
  const accept = useCallback(
    (result: Room, refresh = false) => {
      setRoom(result);
      setError("");
      setOffline(false);
      if (preview) return;
      // Saving the first correction changes an incorrect answer back to a draft.
      // Refresh the dashboard on that transition, not on every keystroke.
      const tasks = JSON.stringify([
        result.phrase_requests,
        result.lesson.planned_minutes,
        result.lesson.unestimated,
        result.blocks
          .filter((b) => b.homework || b.review)
          .map((b) => [
            b.id,
            b.status,
            b.due,
            b.review,
            b.priority,
            b.adaptive?.pending,
            b.adaptive?.completed,
            b.attempts.length,
            b.comment,
          ]),
      ]);
      if (
        refresh ||
        (lastTasks.current !== undefined && lastTasks.current !== tasks)
      )
        void onChange.current().catch(() => {});
      lastTasks.current = tasks;
    },
    [preview],
  );
  const load = useCallback<Load>(async () => {
    // A slow GET still gets to paint. Collapse invalidations into one follow-up.
    if (pending.current || reading.current) {
      queued.current = true;
      return reading.current ?? undefined;
    }
    queued.current = false;
    const generation = readGeneration.current;
    async function read() {
      try {
        const result = await api<Room>(route);
        if (!mounted.current || generation !== readGeneration.current) return;
        accept(result);
        return result;
      } catch (e) {
        if (!mounted.current || generation !== readGeneration.current) return;
        if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
          setError(e.message);
          setRoom(undefined);
        } else {
          setOffline(true);
          setError(errorText(e));
        }
      } finally {
        if (generation === readGeneration.current) {
          reading.current = null;
          if (queued.current && mounted.current) void load();
        }
      }
    }
    reading.current = read();
    return reading.current;
  }, [route, accept]);
  const command = useCallback<Command>(
    async (action, payload) => {
      if (preview)
        throw new ApiError(403, "В предпросмотре нельзя менять урок.");
      // Concurrent POST responses can describe different snapshots. Reconcile last.
      readGeneration.current++;
      reading.current = null;
      if (pending.current) stale.current = true;
      pending.current++;
      try {
        const result = await api<Room>(route + "/" + action, payload);
        if (mounted.current) {
          const refresh = !["save", "hint"].includes(action);
          if (!stale.current) accept(result, refresh);
          else if (refresh) void onChange.current().catch(() => {});
        }
        return result;
      } catch (e) {
        if (e instanceof ApiError && [401, 403, 404, 409].includes(e.status))
          stale.current = true;
        throw e;
      } finally {
        if (
          !--pending.current &&
          (stale.current || queued.current) &&
          mounted.current
        ) {
          stale.current = false;
          void load();
        }
      }
    },
    [accept, load, preview, route],
  );
  useEffect(() => {
    mounted.current = true;
    let active = true;
    let socket: WebSocket | undefined;
    let reconnect: number | undefined;
    // The server subscribes before accepting the socket. Load once at that
    // boundary, with an HTTP fallback for slow or blocked WebSockets.
    const initialRead = window.setTimeout(() => void load(), 100);
    let backoff = 1000;
    let checkNewSession = false;
    function reconcileClass() {
      setSync((s) => ({ ...s, board: s.board + 1, chat: s.chat + 1 }));
    }
    async function refreshDisconnectedRoom() {
      // Another tab may have rotated the session. A save in flight can defer the
      // read, so also try on the next poll. Only reconnect after an authorized read.
      const current = await load();
      if (current && checkNewSession) connect();
    }
    function connect() {
      if (!active || !navigator.onLine || (socket && socket.readyState <= 1))
        return;
      clearTimeout(reconnect);
      checkNewSession = false;
      socket = new WebSocket(
        (location.protocol === "https:" ? "wss://" : "ws://") +
          location.host +
          "/ws/room/" +
          lessonId +
          "/",
      );
      socket.onopen = () => {
        if (active) {
          clearTimeout(initialRead);
          backoff = 1000;
          setConnected(true);
          reconcileClass();
          void load();
        }
      };
      socket.onmessage = (event) => {
        if (!active) return;
        const { type } = JSON.parse(event.data);
        if (type === "ready") return;
        if (type === "chat")
          setSync((s) => ({
            ...s,
            chat: s.chat + 1,
            incoming: s.incoming + 1,
          }));
        else if (type === "board")
          setSync((s) => ({ ...s, board: s.board + 1 }));
        else void load();
      };
      socket.onclose = (e) => {
        if (!active) return;
        clearTimeout(initialRead);
        setConnected(false);
        if ([4401, 4403, 4404].includes(e.code)) {
          checkNewSession = e.code === 4403;
          void refreshDisconnectedRoom();
          return;
        }
        if (!reading.current && lastTasks.current === undefined) void load();
        reconnect = window.setTimeout(connect, backoff);
        backoff = Math.min(backoff * 2, 30000);
      };
    }
    function resume() {
      if (!document.hidden) {
        connect();
        reconcileClass();
        void load();
      }
    }
    function disconnect() {
      setOffline(true);
      socket?.close();
    }
    connect();
    const poll = window.setInterval(() => {
      if (
        !document.hidden &&
        navigator.onLine &&
        socket?.readyState !== WebSocket.OPEN
      )
        void refreshDisconnectedRoom();
    }, 2000);
    const reconcile = window.setInterval(() => {
      if (!document.hidden && navigator.onLine) {
        reconcileClass();
        void load();
      }
    }, 20000);
    window.addEventListener("offline", disconnect);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      active = false;
      mounted.current = false;
      readGeneration.current++;
      reading.current = null;
      clearInterval(poll);
      clearInterval(reconcile);
      clearTimeout(reconnect);
      clearTimeout(initialRead);
      socket?.close();
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [lessonId, load]);
  return { room, error, connected, offline, load, command, sync };
}
