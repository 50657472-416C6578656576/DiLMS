import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, Pencil, Plus } from "lucide-react";
import { useAutosave } from "./timing/useAutosave";
import { Message, useStudio } from "./studio";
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
  profession: { label: "Профессия", empty: "Указать профессию", limit: 200 },
  interests: { label: "Интересы", empty: "Добавить интересы", limit: 3000 },
  preferences: {
    label: "Пожелания к занятиям",
    empty: "Добавить пожелания",
    limit: 3000,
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
  const [editing, setEditing] = useState(false);
  const remote = useMemo(
    () => ({
      version: student.profile_version,
      values: { [field]: value },
    }),
    [student.profile_version, field, value],
  );
  const automatic = ["continuation", "revision", "notes"].includes(field);
  const draft = useAutosave(
    remote,
    async ({ base, patch }) => {
      const state = await save("student-field", {
        id: student.id,
        field,
        previous: base.values[field],
        value: patch[field],
      });
      const updated = state.students.find(
        (current) => current.id === student.id,
      );
      if (!updated) throw Error("Missing student");
      return {
        version: updated.profile_version,
        values: { [field]: updated[field] },
      };
    },
    automatic,
  );
  const { busy, conflict, saved } = draft;
  function close() {
    draft.discard();
    setEditing(false);
  }
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const restoreFocus = useRef(false);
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

  const titleStyle = field === "goal" ? "ui-kicker" : "ui-field-label";
  if (!editing) {
    return (
      <button
        ref={button}
        className="ui-field-read"
        type="button"
        aria-label={`Изменить поле «${label}»`}
        aria-describedby={`student-${field}-value`}
        onClick={() => {
          draft.discard();
          setEditing(true);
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
    <form
      className="ui-form ui-field-edit"
      onSubmit={(e) => {
        e.preventDefault();
        if (saved) close();
        else
          draft.submit(() => {
            setEditing(false);
            notify("Изменения сохранены");
          });
      }}
    >
      <label className={titleStyle} htmlFor={`student-${field}`}>
        {label}
      </label>
      <textarea
        ref={input}
        id={`student-${field}`}
        aria-label={label}
        value={draft.value(field)}
        rows={3}
        maxLength={limit}
        placeholder={empty}
        onCompositionStart={draft.onCompositionStart}
        onCompositionEnd={draft.onCompositionEnd}
        onChange={(e) => draft.change(field, e.target.value)}
        onKeyDown={(e) => {
          if (busy || e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            e.preventDefault();
            close();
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
              draft.keepLocal();
              input.current?.focus();
            }}
          >
            Продолжить с моим текстом
          </button>
        </div>
      ) : draft.error ? (
        <Message error={draft.error} />
      ) : saved ? (
        <small role="status">Сохранено</small>
      ) : automatic && !busy ? (
        <small>
          {draft.manual ? "Подтвердите сохранение" : "Сохраняем автоматически"}
        </small>
      ) : null}
      <div className="ui-row">
        <button
          className="ui-btn"
          type="submit"
          title="Сохранить (Ctrl или ⌘ + Enter)"
          disabled={(!draft.dirty && !saved) || busy || !!conflict}
        >
          <Check />
          {busy ? "Сохраняем…" : saved ? "Готово" : "Сохранить"}
        </button>
        <button
          className="ui-link"
          type="button"
          disabled={busy}
          onClick={close}
        >
          Отмена
        </button>
      </div>
    </form>
  );
}
