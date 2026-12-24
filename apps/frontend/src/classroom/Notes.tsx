import { useState, type FormEvent } from "react";
import { Check, LockKeyhole, NotebookPen } from "lucide-react";
import { ErrorBox, useOperation, type Command } from "./common";
import { Panda } from "./Panda";
import { useUnsavedChanges } from "../navigation";
import type { Room } from "../types";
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
  const [draft, setDraft] = useState<Room>();
  const [saved, setSaved] = useState(false);
  const data = draft ?? room;
  const moved = draft && draft.material_id !== room.material_id;
  const conflict = draft && (moved || draft.note_version !== room.note_version);
  useUnsavedChanges(!!draft);
  function field(
    key: "summary" | "private_note" | "continuation" | "revision",
    label: string,
    placeholder: string,
  ) {
    return (
      <label>
        {label}
        <textarea
          maxLength={16000}
          disabled={busy}
          rows={key === "summary" ? 4 : 2}
          value={data[key] ?? ""}
          placeholder={placeholder}
          onChange={(e) => {
            setDraft({ ...data, [key]: e.target.value });
            setSaved(false);
          }}
        />
      </label>
    );
  }
  function save(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    void run(async () => {
      const { summary, private_note, continuation, revision, note_version } =
        draft;
      await command("notes", {
        material_id: draft.material_id,
        summary,
        private_note,
        continuation,
        revision,
        note_version,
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
              : "Заметки изменились в другой вкладке"}
          </strong>
          <details>
            <summary>Посмотреть текущую версию</summary>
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
              onClick={() =>
                setDraft({ ...draft, note_version: room.note_version })
              }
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
