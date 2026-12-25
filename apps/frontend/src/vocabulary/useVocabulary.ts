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
  definition: string;
  examples: string[];
  review?: {
    due_on: string;
    stage: number;
    due: boolean;
    revision: number;
  } | null;
};
export type PhraseRequest = {
  id: number;
  phrase: string;
  lesson_id: number | null;
  lesson_revision: number | null;
  visible_to_student: boolean;
};
export type Draft = Pick<
  Entry,
  "term" | "translation" | "topic" | "examples"
> & {
  // An absent definition keeps the optional input collapsed. An empty string clears it.
  definition?: string;
};
export type Action = "edit" | "examples" | "definition" | "remove";
type WriteAction = Action | "add" | "ask" | "resolve" | "withdraw" | "review";
export type Editor = {
  action: Action;
  original: Entry;
  draft: Draft;
};

export function useVocabulary(studentId: number, inLesson: boolean) {
  const path = "vocabulary/" + studentId;
  const [entries, setEntries] = useState<Entry[]>();
  const [requests, setRequests] = useState<PhraseRequest[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<WriteAction>();
  const sequence = useRef(0);
  const reading = useRef(false);
  const writing = useRef(false);

  const reload = useCallback(async () => {
    if (writing.current || reading.current || document.hidden) return;
    reading.current = true;
    const request = ++sequence.current;
    try {
      const result = await api<{ entries: Entry[]; requests: PhraseRequest[] }>(
        path,
      );
      if (sequence.current !== request) return;
      setEntries(result.entries);
      setRequests(result.requests);
      setError("");
    } catch (e) {
      if (sequence.current !== request) return;
      setError(errorText(e));
      if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
        setEntries(undefined);
        setRequests(undefined);
      }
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

  async function save(action: WriteAction, body: object) {
    if (writing.current)
      throw new ApiError(409, "Дождитесь сохранения изменений.");
    // Ignore any list response that predates this write.
    ++sequence.current;
    reading.current = false;
    writing.current = true;
    setBusy(action);
    try {
      const result = await api<
        { entry: Entry } | { request: PhraseRequest } | { ok: true }
      >(path + "/" + action, body);
      if ("entry" in result) {
        const { entry } = result;
        setEntries((items) => {
          if (!items) return items;
          // A matching translation may already exist when a question is answered.
          if (!items.some((item) => item.id === entry.id))
            return [entry, ...items];
          // A changed term or translation resets the schedule and omits review.
          return items.map((item) => (item.id === entry.id ? entry : item));
        });
      } else if ("request" in result) {
        setRequests((items) => [result.request, ...(items ?? [])]);
      } else if (action === "ask") {
        // The server received our first try. It may already have been answered.
        writing.current = false;
        void reload();
      } else if (action === "remove" && "id" in body) {
        setEntries((items) => items?.filter((item) => item.id !== body.id));
      }
      if ((action === "resolve" || action === "withdraw") && "id" in body)
        setRequests((items) => items?.filter((item) => item.id !== body.id));
    } catch (e) {
      if (e instanceof ApiError && [401, 403, 404, 409].includes(e.status)) {
        writing.current = false;
        void reload();
      }
      throw e;
    } finally {
      writing.current = false;
      setBusy(undefined);
    }
  }
  return { entries, requests, error, busy, reload, save };
}
