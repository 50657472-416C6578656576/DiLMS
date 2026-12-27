import { useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "../api";
import { errorText } from "../classroom/common";

export type Message = {
  id: number;
  mine: boolean;
  created: string;
  text: string | null;
  revision: number;
};
type HistoryPage = { messages: Message[]; more: boolean };
type Page = HistoryPage & { cursor: number };

// A POST response or an older page can arrive after a deletion. A tombstone
// always wins over an earlier copy, even outside the currently visible range.
function merge(previous: Map<number, Message>, next: Message[]) {
  const rows = new Map(previous);
  for (const message of next) {
    if ((rows.get(message.id)?.revision ?? 0) < message.revision)
      rows.set(message.id, message);
  }
  return rows;
}

export function useHistory(path: string, sync: number, epoch: number) {
  const [rows, setRows] = useState(new Map<number, Message>());
  const [before, setBefore] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState("");
  const [revoked, setRevoked] = useState(false);
  const refresh = useRef<() => void>(() => {});

  function checkAccess(e: unknown) {
    if (e instanceof ApiError && [401, 403, 404].includes(e.status))
      setRevoked(true);
  }

  function add(next: Message[]) {
    if (next.length) setRows((current) => merge(current, next));
  }

  useEffect(() => {
    let cursor: number | null = null;
    let active = true;
    let reading = false;
    let queued = false;

    // One in-flight read, plus a follow-up if an event raced the response.
    refresh.current = async () => {
      queued = true;
      if (reading) return;
      reading = true;
      while (active && queued) {
        queued = false;
        try {
          const first = cursor === null;
          const page: Page = await api<Page>(
            first ? path : path + "/changes/" + cursor,
          );
          if (!active) return;
          cursor = page.cursor;
          if (first) {
            setBefore(page.more ? page.messages[0].id : null);
            setReady(true);
          } else if (page.more) {
            queued = true;
          }
          add(page.messages);
          setFailure("");
        } catch (e) {
          if (!active) return;
          checkAccess(e);
          setFailure(errorText(e));
        }
      }
      reading = false;
    };
    return () => {
      active = false;
    };
  }, [path]);

  useEffect(() => {
    if (!revoked) refresh.current();
  }, [sync, epoch, revoked]);

  async function older() {
    if (before === null) return;
    try {
      const page = await api<HistoryPage>(path + "/before/" + before);
      add(page.messages);
      setBefore(page.more ? page.messages[0].id : null);
    } catch (e) {
      checkAccess(e);
      throw e;
    }
  }

  // The pagination boundary only moves on an explicit request for older
  // messages. An update to an unseen row must not create a hole in the log.
  const messages = useMemo(
    () =>
      Array.from(rows.values())
        .filter((m) => before === null || m.id >= before)
        .sort((a, b) => a.id - b.id),
    [rows, before],
  );
  return {
    messages,
    ready,
    failure,
    revoked,
    more: before !== null,
    older,
    add,
    checkAccess,
    refresh,
  };
}
