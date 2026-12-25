import { useLayoutEffect, useRef, useState } from "react";
import { Check, Pencil, Plus } from "lucide-react";
import { useUnsavedChanges } from "./navigation";
import { Message, useStudio, useSubmit } from "./studio";
import type { Student } from "./types";

const fields = {
  continuation: {
    label: "Остановились на…",
    empty: "Указать, где остановились",
    limit: 16000,
  },
  revision: {
    label: "Повторить",
    empty: "Добавить тему для повторения",
    limit: 16000,
  },
  notes: {
    label: "Личные заметки",
    empty: "Добавить заметку",
    limit: 12000,
  },
  goal: { label: "Цель обучения", empty: "Добавить цель", limit: 5000 },
};

export function StudentField({
  student,
  field,
}: {
  student: Student;
  field: keyof typeof fields;
}) {
  const { save, notify } = useStudio();
  const { label, empty, limit } = fields[field];
  const value = student[field];
  const [draft, setDraft] = useState<{ previous: string; text: string }>();
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const restoreFocus = useRef(false);
  const editing = !!draft;
  const changed = !!draft && draft.text.trim() !== draft.previous;
  const matches = changed && value === draft.text.trim();
  const conflict = draft && value !== draft.previous && !matches;
  useUnsavedChanges(changed && !matches);
  useLayoutEffect(() => {
    const area = input.current;
    if (area) {
      area.focus();
      area.setSelectionRange(area.value.length, area.value.length);
      restoreFocus.current = true;
    } else if (
      restoreFocus.current &&
      document.activeElement === document.body
    ) {
      button.current?.focus({ preventScroll: true });
    }
  }, [editing]);

  const { submit, error, busy, clearError } = useSubmit(async () => {
    if (!draft || conflict || !changed) return;
    if (!matches)
      await save("student-field", {
        id: student.id,
        field,
        previous: draft.previous,
        value: draft.text,
      });
    setDraft(undefined);
    notify("Изменения сохранены");
  });
  const titleStyle = field === "goal" ? "ui-kicker" : "ui-field-label";
  if (!draft) {
    return (
      <button
        ref={button}
        className="ui-field-read"
        type="button"
        aria-label={`Изменить поле «${label}»`}
        aria-describedby={`student-${field}-value`}
        onClick={() => {
          clearError();
          setDraft({ previous: value, text: value });
        }}
      >
        <span className={titleStyle}>{label}</span>
        {value ? <Pencil aria-hidden /> : <Plus aria-hidden />}
        <span
          id={`student-${field}-value`}
          className={value ? "ui-field-value" : "ui-field-empty"}
        >
          {value || empty}
        </span>
      </button>
    );
  }
  return (
    <form className="ui-form ui-field-edit" onSubmit={submit}>
      <label className={titleStyle} htmlFor={`student-${field}`}>
        {label}
      </label>
      <textarea
        ref={input}
        id={`student-${field}`}
        aria-label={label}
        value={draft.text}
        readOnly={busy}
        rows={3}
        maxLength={limit}
        placeholder={empty}
        onChange={(e) => {
          clearError();
          setDraft({ ...draft, text: e.target.value });
        }}
        onKeyDown={(e) => {
          if (busy || e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            e.preventDefault();
            setDraft(undefined);
          } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      {field === "goal" && <small>Цель доступна ученику.</small>}
      {conflict && !busy ? (
        <div className="ui-field-conflict" role="alert">
          <strong>Поле уже изменили. Сейчас сохранено</strong>
          <p>{value || "Поле пустое"}</p>
          <button
            type="button"
            className="ui-link"
            onClick={() => {
              clearError();
              setDraft({ ...draft, previous: value });
              input.current?.focus();
            }}
          >
            Продолжить с моим текстом
          </button>
        </div>
      ) : matches ? (
        <small role="status">Этот текст уже сохранён.</small>
      ) : (
        <Message error={error} />
      )}
      <div className="ui-row">
        <button
          className="ui-btn"
          type="submit"
          title="Сохранить (Ctrl или ⌘ + Enter)"
          disabled={!changed || busy || conflict}
        >
          <Check />
          {busy ? "Сохраняем…" : matches ? "Готово" : "Сохранить"}
        </button>
        <button
          className="ui-link"
          type="button"
          disabled={busy}
          onClick={() => setDraft(undefined)}
        >
          Отмена
        </button>
      </div>
    </form>
  );
}
