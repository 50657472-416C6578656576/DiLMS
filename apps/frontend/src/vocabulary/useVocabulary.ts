import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api";
import { errorText } from "../studio";

export type Entry = {
  id: number;
  revision: number;
  term: string;
  translation: string;
  topic: string;
  lesson_id: number | null;
  visible_to_student: boolean;
  author: "teacher" | "student";
  examples: string[];
};
export type Draft = Pick<Entry, "term" | "translation" | "topic" | "examples">;
export type Action = "edit" | "examples" | "remove";
export type Editor = { action: Action; original: Entry; draft: Draft };

export function useVocabulary(studentId: number, inLesson: boolean) {
  const path = "vocabulary/" + studentId;
  const [entries, setEntries] = useState<Entry[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<Action | "add">();
  const sequence = useRef(0);
  const reading = useRef(false);
  const writing = useRef(false);

  const reload = useCallback(async () => {
    if (writing.current || reading.current || document.hidden) return;
    reading.current = true;
    const request = ++sequence.current;
    try {
      const result = await api<{ entries: Entry[] }>(path);
      if (sequence.current !== request) return;
      setEntries(result.entries);
      setError("");
    } catch (e) {
      if (sequence.current !== request) return;
      setError(errorText(e));
      if (e instanceof ApiError && [401, 403, 404].includes(e.status))
        setEntries(undefined);
    } finally {
      if (sequence.current === request) reading.current = false;
    }
  }, [path]);

  useEffect(() => {
    void reload();
    const timer = window.setInterval(reload, inLesson ? 4000 : 12000);
    window.addEventListener("focus", reload);
    document.addEventListener("visibilitychange", reload);
    return () => {
      ++sequence.current;
      reading.current = false;
      clearInterval(timer);
      window.removeEventListener("focus", reload);
      document.removeEventListener("visibilitychange", reload);
    };
  }, [inLesson, reload]);

  async function save(action: Action | "add", body: object) {
    if (writing.current)
      throw new ApiError(409, "Дождитесь сохранения изменений.");
    // Ignore any list response that predates this write.
    ++sequence.current;
    reading.current = false;
    writing.current = true;
    setBusy(action);
    try {
      const result = await api<{ entry: Entry } | { ok: true }>(
        path + "/" + action,
        body,
      );
      if ("entry" in result) {
        const { entry } = result;
        setEntries((items) => {
          if (!items) return items;
          if (action === "add") return [entry, ...items];
          return items.map((item) => (item.id === entry.id ? entry : item));
        });
      } else if ("id" in body) {
        setEntries((items) => items?.filter((item) => item.id !== body.id));
      }
    } catch (e) {
      if (e instanceof ApiError && [404, 409].includes(e.status)) {
        writing.current = false;
        void reload();
      }
      throw e;
    } finally {
      writing.current = false;
      setBusy(undefined);
    }
  }
  return { entries, error, busy, reload, save };
}
