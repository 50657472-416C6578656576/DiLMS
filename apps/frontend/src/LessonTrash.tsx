import { ApiError } from "./api";
import { hasUnsavedChanges } from "./navigation";
import { useState } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import {
  FormActions,
  Modal,
  dateLabel,
  dayKey,
  lessonStatuses,
  localTime,
  useStudio,
  useSubmit,
} from "./studio";
import type { DeletedLesson } from "./types";
import "./lesson-trash.css";

function when(lesson: DeletedLesson, zone: string) {
  return (
    dateLabel(dayKey(lesson.start, zone), {
      day: "numeric",
      month: "long",
      year: "numeric",
    }) +
    ", " +
    localTime(lesson.start, zone)
  );
}

type Change = {
  lesson: DeletedLesson;
  restore?: boolean;
  settings?: boolean;
  edited?: boolean;
};
function Confirm({
  change: { lesson, restore, settings, edited },
  close,
}: {
  change: Change;
  close: () => void;
}) {
  const { state, save, open, notify } = useStudio();
  const pupil = state.students.find((s) => s.id === lesson.student);
  const title = restore ? "Восстановить занятие" : "Удалить занятие";
  const { submit, busy, error } = useSubmit(async () => {
    if (!restore && hasUnsavedChanges()) {
      throw new ApiError(
        409,
        "Есть несохранённые изменения. Сначала сохраните их или закройте черновик.",
      );
    }
    const route = location.hash;
    await save(restore ? "restore-lesson" : "delete-lesson", {
      id: lesson.id,
      student: lesson.student,
      revision: lesson.revision,
    });
    close();
    if (settings) {
      open(null);
      if (
        location.hash === route &&
        /^#(lesson|homework|preview)\//.test(route)
      ) {
        location.hash =
          "student/" +
          lesson.student +
          "/" +
          dayKey(lesson.start, state.me.timezone).slice(0, 7);
      }
    }
    notify(restore ? "Занятие восстановлено" : "Занятие в корзине календаря");
  });
  const cancel = () => {
    if (!busy) close();
  };
  return (
    <Modal title={title + "?"} onClose={cancel}>
      <form className="ui-form" onSubmit={submit}>
        <div>
          <strong>{lesson.title}</strong>
          <p className="ui-sub">
            {pupil?.name} · {when(lesson, state.me.timezone)}
          </p>
        </div>
        {restore ? (
          <p>
            Занятие вернётся в календарь со статусом «
            {lessonStatuses[lesson.status]}».
            {lesson.published
              ? " Ученик снова увидит урок."
              : " Урок останется скрытым от ученика."}
          </p>
        ) : (
          <p>
            Из расписания исчезнет только эта встреча. Связанные с ней слова и
            вопросы скроются. Занятие со всеми материалами и ответами можно
            вернуть из корзины в календаре.
          </p>
        )}
        {edited && (
          <p role="alert">
            Несохранённые изменения настроек пропадут. В корзину попадёт
            последняя сохранённая версия занятия.
          </p>
        )}
        {lesson.status === "completed" && (
          <p className="ui-sub">
            {restore
              ? "Если при удалении вернули списанное занятие, оно снова спишется."
              : "Если занятие было списано, оно вернётся на баланс ученика."}
          </p>
        )}
        <FormActions busy={busy} error={error} onCancel={cancel}>
          {restore ? "Восстановить" : "В корзину"}
        </FormActions>
      </form>
    </Modal>
  );
}

export function LessonTrashAction({
  lesson,
  settings,
  edited,
  restore,
  disabled,
}: Change & { disabled?: boolean }) {
  const [change, setChange] = useState<Change>();
  const label = restore ? "Восстановить занятие" : "Удалить занятие";
  const Icon = restore ? RotateCcw : Trash2;
  return (
    <>
      <button
        className={
          settings ? "ui-link lesson-remove" : "ui-icon lesson-trash-action"
        }
        type="button"
        disabled={disabled}
        title={label}
        aria-haspopup="dialog"
        aria-label={settings ? label : label + " · " + lesson.title}
        onClick={() => setChange({ lesson, settings, restore, edited })}
      >
        <Icon aria-hidden="true" size={16} />
        {settings && label}
      </button>
      {change && <Confirm change={change} close={() => setChange(undefined)} />}
    </>
  );
}

export function LessonTrash() {
  const { state } = useStudio();
  const removed = state.deleted_lessons;
  if (!state.me.teacher || !removed?.length) return null;
  const pupils = new Map(state.students.map((s) => [s.id, s]));
  return (
    <details className="lesson-trash">
      <summary>
        <Trash2 size={16} aria-hidden="true" />
        Корзина · {removed.length}
      </summary>
      {removed.map((lesson) => {
        const pupil = pupils.get(lesson.student);
        return (
          <div key={lesson.id} className="ui-list-row">
            <div className="ui-row-body">
              <strong>{lesson.title}</strong>
              <small>
                {pupil?.name} · {when(lesson, state.me.timezone)}
              </small>
              {pupil?.archived && (
                <small>Сначала восстановите профиль ученика.</small>
              )}
            </div>
            {!pupil?.archived && <LessonTrashAction lesson={lesson} restore />}
          </div>
        );
      })}
    </details>
  );
}
