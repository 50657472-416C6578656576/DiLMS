import { useMemo } from "react";
import { Check, LockKeyhole, NotebookPen } from "lucide-react";
import { ErrorBox, type Command } from "./common";
import { useAutosave } from "../timing/useAutosave";
import { roomSnapshot } from "../timing/notes";
import type { Room } from "../types";
type NoteField = "summary" | "private_note" | "continuation" | "revision";

export function Notes({ room, command }: { room: Room; command: Command }) {
  const snapshot = useMemo(() => roomSnapshot(room), [room]);
  const draft = useAutosave(snapshot, async ({ base, patch }) => {
    const result = await command("notes", {
      material_id: base.material,
      note_version: base.version,
      previous_progress: base.progress,
      ...patch,
    });
    return roomSnapshot(result);
  });
  const moved = draft.conflict === "material";
  const progressConflict = draft.conflict === "progress";
  function field(key: NoteField, label: string, placeholder: string) {
    return (
      <label>
        {label}
        <textarea
          maxLength={16000}
          rows={key === "summary" ? 4 : 2}
          value={draft.value(key)}
          placeholder={placeholder}
          onCompositionStart={draft.onCompositionStart}
          onCompositionEnd={draft.onCompositionEnd}
          onChange={(e) => draft.change(key, e.target.value)}
        />
      </label>
    );
  }
  return (
    <form
      className="cr-stack"
      onSubmit={(e) => {
        e.preventDefault();
        draft.submit();
      }}
    >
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
      </section>
      {draft.conflict && (
        <div className="cr-alert cr-danger cr-stack" role="alert">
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
                  Остановились на… {draft.remote.progress?.continuation || "—"}
                </p>
                <p className="cr-copy">
                  Повторить — {draft.remote.progress?.revision || "—"}
                </p>
                <strong>В записях урока</strong>
              </>
            )}
            {[
              draft.remote.values.summary,
              draft.remote.values.private_note,
              draft.remote.values.continuation,
              draft.remote.values.revision,
            ].map((s, i) => (
              <p key={i} className="cr-copy">
                {s || "—"}
              </p>
            ))}
          </details>
          <button type="button" className="cr-button" onClick={draft.discard}>
            Загрузить с сервера
          </button>
          {!moved && (
            <button
              type="button"
              className="cr-button"
              onClick={draft.keepLocal}
            >
              Оставить мой вариант
            </button>
          )}
        </div>
      )}
      {!draft.conflict && <ErrorBox message={draft.error ?? ""} />}
      <button
        type="submit"
        className="cr-button cr-primary"
        disabled={draft.busy || !draft.dirty || !!draft.conflict}
      >
        <Check size={16} />
        {draft.busy ? "Сохраняем…" : "Сохранить записи"}
      </button>
      {draft.dirty && !draft.busy && !draft.error && !draft.conflict && (
        <span className="cr-muted" role="status">
          {draft.manual
            ? "Подтвердите сохранение записей"
            : "Скоро сохраним автоматически"}
        </span>
      )}
      {draft.saved && (
        <span role="status" className="cr-muted">
          Записи сохранены
        </span>
      )}
    </form>
  );
}
