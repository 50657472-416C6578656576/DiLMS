import { useState, useEffect, type FormEvent } from "react";
import { Check, LockKeyhole, NotebookPen } from "lucide-react";
import { ErrorBox, useOperation, type Command } from "./common";
import { Panda } from "./Panda";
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
  const conflict = draft && draft.note_version !== room.note_version;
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
  useEffect(() => {
    if (!draft) return;
    function leave(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    function navigate(event: MouseEvent) {
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest("a");
      if (
        link?.target !== "_blank" &&
        link?.hash &&
        !window.confirm("Выйти из урока без сохранения заметок?")
      )
        event.preventDefault();
    }
    window.addEventListener("beforeunload", leave);
    document.addEventListener("click", navigate, true);
    return () => {
      window.removeEventListener("beforeunload", leave);
      document.removeEventListener("click", navigate, true);
    };
  }, [draft]);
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
          <strong>Заметки изменились в другой вкладке</strong>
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
          <button
            type="button"
            className="cr-button"
            onClick={() =>
              setDraft({ ...draft, note_version: room.note_version })
            }
          >
            Оставить мой вариант
          </button>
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
