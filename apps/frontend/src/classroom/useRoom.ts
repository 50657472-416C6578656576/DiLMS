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
  const [connected, setConnected] = useState(false);
  const [offline, setOffline] = useState(!navigator.onLine);
  const readGeneration = useRef(0);
  const pending = useRef(0);
  const stale = useRef(false);
  const mounted = useRef(false);
  const onChange = useRef(onRefresh);
  useEffect(() => {
    onChange.current = onRefresh;
  }, [onRefresh]);
  const route = (preview ? "preview/" : "room/") + lessonId;
  const load = useCallback<Load>(async () => {
    const generation = ++readGeneration.current;
    try {
      const result = await api<Room>(route);
      if (!mounted.current || generation !== readGeneration.current) return;
      if (pending.current) {
        stale.current = true;
        return;
      }
      setRoom(result);
      setError("");
      setOffline(false);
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
    }
  }, [route]);
  const command = useCallback<Command>(
    async (action, payload) => {
      if (preview)
        throw new ApiError(403, "В предпросмотре нельзя менять урок.");
      // Concurrent POST responses can describe different snapshots. Reconcile last.
      readGeneration.current++;
      if (pending.current) stale.current = true;
      pending.current++;
      try {
        const result = await api<Room>(route + "/" + action, payload);
        if (mounted.current) {
          if (!stale.current) setRoom(result);
          setOffline(false);
          setError("");
          if (!["save", "hint"].includes(action))
            void onChange.current().catch(() => {});
        }
        return result;
      } catch (e) {
        if (e instanceof ApiError && [401, 403, 404, 409].includes(e.status))
          stale.current = true;
        throw e;
      } finally {
        if (!--pending.current && stale.current && mounted.current) {
          stale.current = false;
          void load();
        }
      }
    },
    [load, preview, route],
  );
  useEffect(() => {
    mounted.current = true;
    let active = true;
    let socket: WebSocket | undefined;
    let reconnect: number | undefined;
    let backoff = 1000;
    function connect() {
      if (!active || !navigator.onLine || (socket && socket.readyState <= 1))
        return;
      clearTimeout(reconnect);
      socket = new WebSocket(
        (location.protocol === "https:" ? "wss://" : "ws://") +
          location.host +
          "/ws/room/" +
          lessonId +
          "/",
      );
      socket.onopen = () => {
        if (active) {
          backoff = 1000;
          setConnected(true);
          void load();
        }
      };
      socket.onmessage = () => {
        if (active) void load();
      };
      socket.onclose = (e) => {
        if (!active) return;
        setConnected(false);
        if ([4401, 4403, 4404].includes(e.code)) {
          void load();
          return;
        }
        reconnect = window.setTimeout(connect, backoff);
        backoff = Math.min(backoff * 2, 30000);
      };
    }
    function resume() {
      if (!document.hidden) {
        connect();
        void load();
      }
    }
    function disconnect() {
      setOffline(true);
      socket?.close();
    }
    void load();
    connect();
    const poll = window.setInterval(() => {
      if (
        !document.hidden &&
        navigator.onLine &&
        socket?.readyState !== WebSocket.OPEN
      )
        void load();
    }, 2000);
    const reconcile = window.setInterval(() => {
      if (!document.hidden && navigator.onLine) void load();
    }, 20000);
    window.addEventListener("offline", disconnect);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      active = false;
      mounted.current = false;
      readGeneration.current++;
      clearInterval(poll);
      clearInterval(reconcile);
      clearTimeout(reconnect);
      socket?.close();
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [lessonId, load]);
  return { room, error, connected, offline, load, command };
}
