import { useState, type FormEvent } from "react";
import { Check, LockKeyhole, NotebookPen } from "lucide-react";
import { ErrorBox, useOperation, type Command } from "./common";
import { Panda } from "./Panda";
import { useUnsavedChanges } from "../navigation";
import type { Room } from "../types";
type NoteField = "summary" | "private_note" | "continuation" | "revision";
type Draft = { base: Room; changes: Partial<Record<NoteField, string>> };

export function Notes({
  room,
  command,
  mascot,
}: {
  room: Room;
  command: Command;
  mascot: boolean;
}) {
  const { busy, error, run } = useOperation();
  const [draft, setDraft] = useState<Draft>();
  const [saved, setSaved] = useState(false);
  const moved = draft && draft.base.material_id !== room.material_id;
  const progressConflict =
    draft &&
    (["continuation", "revision"] as const).some(
      (key) =>
        key in draft.changes &&
        draft.changes[key]?.trim() !== room[key] &&
        draft.changes[key]?.trim() !== room.profile_progress?.[key] &&
        draft.base.profile_progress?.[key] !== room.profile_progress?.[key],
    );
  const conflict =
    draft &&
    (moved ||
      draft.base.note_version !== room.note_version ||
      progressConflict);
  useUnsavedChanges(!!draft);
  function field(key: NoteField, label: string, placeholder: string) {
    return (
      <label>
        {label}
        <textarea
          maxLength={16000}
          disabled={busy}
          rows={key === "summary" ? 4 : 2}
          value={draft?.changes[key] ?? room[key] ?? ""}
          placeholder={placeholder}
          onChange={(e) => {
            const base = draft?.base ?? room;
            const changes = { ...draft?.changes, [key]: e.target.value };
            if (changes[key] === base[key]) delete changes[key];
            setDraft(
              Object.keys(changes).length ? { base, changes } : undefined,
            );
            setSaved(false);
          }}
        />
      </label>
    );
  }
  function save(e: FormEvent) {
    e.preventDefault();
    if (!draft || conflict) return;
    void run(async () => {
      await command("notes", {
        material_id: draft.base.material_id,
        note_version: draft.base.note_version,
        previous_progress: draft.base.profile_progress,
        ...draft.changes,
      });
      setDraft(undefined);
      setSaved(true);
    });
  }
  return (
    <form className="cr-stack" onSubmit={save}>
      <section className="cr-panel cr-stack">
        <h2 className="cr-row">
          <NotebookPen size={19} />
          Общий конспект
        </h2>
        {field("summary", "Виден ученику", "Новые слова и примеры…")}
      </section>
      <section className="cr-panel cr-stack cr-note">
        <div className="cr-row cr-overline">
          <LockKeyhole size={15} />
          Только мне
        </div>
        {field("private_note", "Личные заметки", "Как прошёл урок?")}
        {field("continuation", "Продолжить с…", "Где остановились?")}
        {field("revision", "Что повторить", "Тема для разминки…")}
        {mascot && <Panda />}
      </section>
      {conflict && (
        <div className="cr-alert cr-danger cr-stack">
          <strong>
            {moved
              ? "Тема занятия изменилась. Скопируйте свои записи перед загрузкой новой темы."
              : progressConflict
                ? "Запись в карточке ученика изменилась. Проверьте её перед сохранением."
                : "Заметки изменились в другой вкладке"}
          </strong>
          <details>
            <summary>Посмотреть текущую версию</summary>
            {progressConflict && (
              <>
                <strong>В карточке ученика</strong>
                <p className="cr-copy">
                  Остановились на… {room.profile_progress?.continuation || "—"}
                </p>
                <p className="cr-copy">
                  Повторить — {room.profile_progress?.revision || "—"}
                </p>
                <strong>В записях урока</strong>
              </>
            )}
            {[
              room.summary,
              room.private_note,
              room.continuation,
              room.revision,
            ].map((s, i) => (
              <p key={i} className="cr-copy">
                {s || "—"}
              </p>
            ))}
          </details>
          <button
            type="button"
            className="cr-button"
            onClick={() => setDraft(undefined)}
          >
            Загрузить с сервера
          </button>
          {!moved && (
            <button
              type="button"
              className="cr-button"
              onClick={() => setDraft({ ...draft, base: room })}
            >
              Оставить мой вариант
            </button>
          )}
        </div>
      )}
      <ErrorBox message={error} />
      <button
        type="submit"
        className="cr-button cr-primary"
        disabled={busy || !draft || !!conflict}
      >
        <Check size={16} />
        {busy ? "Сохраняем…" : "Сохранить записи"}
      </button>
      {saved && (
        <span role="status" className="cr-muted">
          Записи сохранены
        </span>
      )}
    </form>
  );
}
