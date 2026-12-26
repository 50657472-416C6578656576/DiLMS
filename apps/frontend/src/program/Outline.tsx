import { useState } from "react";
import { ClipboardList, LockKeyhole } from "lucide-react";
import { useConfirmChange } from "../ClassConfirm";
import { useUnsavedChanges } from "../navigation";
import { FormActions, Modal, useStudio, useSubmit } from "../studio";
import type { Lesson } from "../types";
import { fields, readOutline, snapshot } from "./fields";
import "./program.css";

export function OutlineFields({
  lesson,
  suffix = "",
}: {
  lesson: Lesson;
  suffix?: string;
}) {
  return (
    <>
      {Object.entries(fields).map(([key, label]) => (
        <label key={key}>
          {label}
          <textarea
            name={key + suffix}
            defaultValue={lesson.outline?.[key]}
            rows={2}
            maxLength={2000}
          />
        </label>
      ))}
    </>
  );
}

export function OutlineSummary({
  outline,
}: {
  outline: Record<string, string>;
}) {
  return (
    <dl className="program-summary">
      {Object.entries(fields).map(
        ([key, label]) =>
          outline[key] && (
            <div key={key}>
              <dt>{label}</dt>
              <dd>{outline[key]}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

export function OutlineEditor({
  lesson,
  close,
}: {
  lesson: Lesson;
  close: () => void;
}) {
  const { save, notify, state } = useStudio();
  const [zone] = useState(state.me.timezone);
  const [dirty, setDirty] = useState(false);
  useUnsavedChanges(dirty);
  const confirm = useConfirmChange();
  const { submit, error, busy } = useSubmit(async (form) => {
    await save("program", {
      ...snapshot(lesson),
      student: lesson.student,
      source_timezone: zone,
      outline: readOutline(form),
    });
    close();
    notify("План урока сохранён");
  });
  async function cancel() {
    if (
      !busy &&
      (!dirty || (await confirm("Закрыть план урока без сохранения?")))
    )
      close();
  }
  return (
    <Modal title="План урока" onClose={cancel}>
      <form
        className="ui-form"
        onSubmit={submit}
        onChange={() => setDirty(true)}
        inert={busy}
      >
        <div>
          <strong>{lesson.title}</strong>
          <p className="ui-row ui-sub">
            <LockKeyhole /> Только преподавателю
          </p>
        </div>
        <OutlineFields lesson={lesson} />
        <p className="ui-sub">
          План сохраняется вместе с темой. Домашнее задание вы выдаёте отдельно
          на странице урока.
        </p>
        <FormActions busy={busy} error={error} onCancel={cancel}>
          Сохранить план
        </FormActions>
      </form>
    </Modal>
  );
}

export function LessonOutline({
  lesson,
  archived,
  edit,
}: {
  lesson: Lesson;
  archived: boolean;
  edit: (lesson: Lesson) => void;
}) {
  const outline = lesson.outline ?? {};
  const filled = Object.keys(outline).length > 0;
  if (!filled && archived) return null;
  return (
    <div className="program-outline">
      {filled && (
        <details>
          <summary>
            {outline.goals || outline.outcome || "Содержание плана"}
          </summary>
          <OutlineSummary outline={outline} />
        </details>
      )}
      {!archived && (
        <button
          className="ui-link"
          aria-label={"План урока · " + lesson.title}
          onClick={() => edit(lesson)}
        >
          <ClipboardList />
          {filled ? "Изменить план" : "План урока"}
        </button>
      )}
    </div>
  );
}
