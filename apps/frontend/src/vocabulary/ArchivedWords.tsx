import { useEffect, useRef, useState } from "react";
import { Archive, ArchiveRestore } from "lucide-react";
import { api } from "../api";
import { errorText, Message } from "../studio";
import type { Lesson } from "../types";
import type { Entry, useVocabulary } from "./useVocabulary";

type Summary = Pick<
  Entry,
  "id" | "revision" | "term" | "translation" | "lesson_id"
>;

export default function ArchivedWords({
  studentId,
  entries,
  teacher,
  lessons,
  save,
  busy,
  onRestored,
}: {
  studentId: number;
  entries: Entry[];
  teacher: boolean;
  lessons: Map<number, Lesson>;
  busy: boolean;
  save: ReturnType<typeof useVocabulary>["save"];
  onRestored: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState<Summary[]>();
  const [error, setError] = useState("");
  const [restoreError, setRestoreError] = useState("");

  // Refreshes can arrive faster than the archive. Let a slow read finish
  // and coalesce later requests without cancelling the only useful response.
  const refresh = useRef<() => void>(() => {});
  useEffect(() => {
    if (!open) return;
    let active = true;
    let running = false;
    let queued = false;
    async function read() {
      if (running) {
        queued = true;
        return;
      }
      running = true;
      do {
        queued = false;
        try {
          const result = await api<{ entries: Summary[] }>(
            `vocabulary/${studentId}/archived`,
          );
          if (!active) return;
          setWords(result.entries);
          setError("");
        } catch (e) {
          if (!active) return;
          setWords(undefined);
          setError(errorText(e));
        }
      } while (active && queued);
      running = false;
    }
    refresh.current = () => void read();
    return () => {
      active = false;
      refresh.current = () => {};
    };
  }, [open, studentId]);
  useEffect(() => refresh.current(), [open, studentId, entries]);

  async function restore({ id, revision }: Summary) {
    setRestoreError("");
    try {
      await save("restore", { id, revision });
      setWords((rows) => rows?.filter((row) => row.id !== id));
      onRestored();
    } catch (e) {
      setRestoreError(errorText(e));
    }
  }

  const activeIds = new Set(entries.map(({ id }) => id));
  const visible = words?.filter(
    ({ id, lesson_id }) =>
      !activeIds.has(id) &&
      (teacher || lesson_id === null || lessons.get(lesson_id)?.published),
  );
  return (
    <div className="voc-archive">
      <button
        className="ui-link"
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          setWords(undefined);
          setError("");
          setRestoreError("");
        }}
      >
        <Archive aria-hidden /> Архив слов
      </button>
      {open && (
        <>
          <Message error={error || restoreError} />
          {!visible && !error && <p role="status">Загружаем архив…</p>}
          {visible?.length === 0 && (
            <p className="ui-sub">В архиве пока нет слов.</p>
          )}
          {visible?.map((row) => (
            <div className="ui-between" key={row.id}>
              <span>
                <strong lang="en">{row.term}</strong>
                {row.translation && " · " + row.translation}
              </span>
              <button
                type="button"
                className="ui-link"
                disabled={busy}
                onClick={() => void restore(row)}
              >
                <ArchiveRestore aria-hidden /> Восстановить
              </button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
