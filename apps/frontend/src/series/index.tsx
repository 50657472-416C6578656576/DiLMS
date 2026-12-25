import { CalendarPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { requestId } from "../api";
import {
  dayKey,
  FormActions,
  lessonStatuses,
  localTime,
  Modal,
  StudentName,
  useStudio,
  useSubmit,
} from "../studio";
import type { Lesson, Student } from "../types";
import "./series.css";

type Slot = {
  start: string;
  duration: number;
  title: string;
  previous_start?: string;
  previous_duration?: number;
  skip?: "individual" | "unchanged" | Exclude<Lesson["status"], "planned">;
};

const reasons = {
  ...lessonStatuses,
  individual: "Индивидуальное время",
  unchanged: "Время совпадает",
};

function stamp(iso: string, zone: string) {
  return new Date(iso).toLocaleString("ru-RU", {
    timeZone: zone,
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function moves(lesson: Lesson) {
  const history = lesson.changes ?? [];
  return history.flatMap((change, i) => {
    const from = change.start;
    const to = history[i + 1]?.start ?? lesson.start;
    if (
      typeof from !== "string" ||
      typeof to !== "string" ||
      Date.parse(from) === Date.parse(to)
    )
      return [];
    return [{ from, to, at: change.at, series: change.scope === "series" }];
  });
}

export function wasMoved(lesson: Lesson) {
  return moves(lesson).length > 0;
}

function Preview({ slots, zone }: { slots: Slot[]; zone: string }) {
  const count = slots.filter((slot) => !slot.skip).length;
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    list.current?.focus();
  }, []);
  return (
    <div role="status">
      <strong>К подтверждению · {count}</strong>
      {count < slots.length && (
        <span className="ui-sub">
          {" "}
          · Без изменений · {slots.length - count}
        </span>
      )}
      <ol
        ref={list}
        className="series-slots"
        tabIndex={0}
        aria-label="Даты занятий"
      >
        {slots.map((slot, i) => (
          <li key={i}>
            <span>{slot.title}</span>
            {slot.previous_start && (
              <small>
                Было · {stamp(slot.previous_start, zone)} ·{" "}
                {slot.previous_duration} мин
              </small>
            )}
            <strong>
              {stamp(slot.start, zone)} · {slot.duration} мин
            </strong>
            {slot.skip && <small>Без изменений · {reasons[slot.skip]}</small>}
          </li>
        ))}
      </ol>
    </div>
  );
}

function SeriesEditor({
  student,
  lesson,
  setMoving,
  onClose,
}: {
  setMoving?: (value: boolean) => void;
  student: number;
  lesson?: Lesson;
  onClose: () => void;
}) {
  const { state, save, notify, today } = useStudio();
  const [zone] = useState(state.me.timezone);
  const [firstDate] = useState(() =>
    lesson
      ? dayKey(lesson.start, zone)
      : new Date(Date.parse(today + "T00:00:00Z") + 86400000)
          .toISOString()
          .slice(0, 10),
  );
  const [request] = useState(requestId);
  const [revisions] = useState(() =>
    lesson
      ? {
          ...Object.fromEntries(
            state.lessons
              .filter(
                (l) => l.series === lesson.series && l.student === student,
              )
              .map((l) => [l.id, l.revision]),
          ),
          [lesson.id]: lesson.revision,
        }
      : undefined,
  );
  const [preview, setPreview] = useState<Slot[]>();
  const { submit, error, busy, clearError } = useSubmit(async (form) => {
    const data = {
      ...Object.fromEntries(form),
      source_timezone: zone,
      student,
      ...(lesson
        ? {
            series_action: "move",
            id: lesson.id,
            revisions,
            include_exceptions: form.has("include_exceptions"),
          }
        : {
            series_action: "create",
            request_id: request,
            published: form.has("published"),
          }),
      confirm: preview,
    };
    setMoving?.(true);
    const result = await save("lesson", data).finally(() => setMoving?.(false));
    if (!preview) {
      setPreview(
        (result as typeof result & { series_preview: Slot[] }).series_preview,
      );
      return;
    }
    onClose();
    if (!lesson)
      location.hash =
        "student/" + student + "/" + String(form.get("date")).slice(0, 7);
    notify(lesson ? "Расписание серии обновлено" : "Серия занятий создана");
  });
  const cancel = () => {
    if (!busy) onClose();
  };
  const editor = (
    <form
      className="ui-form"
      onSubmit={submit}
      onChange={() => {
        setPreview(undefined);
        clearError();
      }}
    >
      <fieldset disabled={busy} className="ui-form">
        {lesson ? (
          <p className="ui-sub">
            Остальные встречи сдвинутся на столько же дней. Время и длительность
            станут общими. Правки в форме выше сохраняются отдельно.
          </p>
        ) : (
          <>
            <p>
              <strong>
                <StudentName student={student} />
              </strong>{" "}
              · Каждую неделю
            </p>
            <label>
              Тема занятий
              <input
                name="title"
                required
                maxLength={240}
                placeholder="Например, Speaking club"
              />
            </label>
            <label>
              Количество занятий
              <input
                name="count"
                type="number"
                defaultValue={4}
                min={2}
                max={52}
                required
              />
            </label>
          </>
        )}
        <label>
          {lesson ? "Новая дата" : "Первая дата"}
          <input
            name="date"
            type="date"
            min={today}
            max="2100-12-31"
            defaultValue={firstDate}
            required
          />
        </label>
        <div className="ui-pair">
          <label>
            {lesson ? "Новое начало" : "Начало"}
            <input
              name="time"
              type="time"
              defaultValue={lesson ? localTime(lesson.start, zone) : "12:00"}
              required
            />
          </label>
          <label>
            {lesson ? "Длительность серии, мин" : "Длительность, мин"}
            <input
              name="duration"
              type="number"
              min={1}
              max={120}
              defaultValue={lesson?.duration ?? state.duration}
              required
            />
          </label>
        </div>
        <p className="ui-sub ui-help">Ваш часовой пояс · {zone}</p>
        {lesson ? (
          <label className="ui-check">
            <input name="include_exceptions" type="checkbox" />
            Изменить и следующие встречи с индивидуальным временем
          </label>
        ) : (
          <label className="ui-check">
            <input name="published" type="checkbox" />
            Показывать занятия ученику
          </label>
        )}
      </fieldset>
      {preview && <Preview slots={preview} zone={zone} />}
      <FormActions
        busy={busy}
        error={error}
        onCancel={lesson ? undefined : cancel}
      >
        {!preview
          ? "Проверить даты"
          : lesson
            ? "Применить к серии"
            : "Создать серию"}
      </FormActions>
    </form>
  );
  return lesson ? (
    editor
  ) : (
    <Modal title="Новая серия занятий" onClose={cancel}>
      {editor}
    </Modal>
  );
}

export function NewSeries({ student }: { student: Student }) {
  const [show, setShow] = useState(false);
  const { state } = useStudio();
  if (!state.me.teacher || student.archived) return null;
  return (
    <>
      <button
        type="button"
        className="ui-btn ui-soft"
        onClick={() => setShow(true)}
      >
        <CalendarPlus /> Серия занятий
      </button>
      {show && (
        <SeriesEditor student={student.id} onClose={() => setShow(false)} />
      )}
    </>
  );
}

export function Series({
  lesson,
  pending,
  setMoving,
}: {
  lesson: Lesson;
  pending: boolean;
  setMoving: (value: boolean) => void;
}) {
  const { state, open } = useStudio();
  const zone = state.me.timezone;
  const history = moves(lesson);
  const editable =
    lesson.series &&
    lesson.status === "planned" &&
    Date.parse(lesson.start) > Date.now();
  if (!state.me.teacher || (!editable && !history.length)) return null;
  return (
    <section className="ui-form series-settings" inert={pending}>
      {editable && (
        <details>
          <summary>Изменить это и следующие занятия</summary>
          <SeriesEditor
            lesson={lesson}
            setMoving={setMoving}
            student={lesson.student}
            onClose={() => open(null)}
          />
        </details>
      )}
      {!!history.length && (
        <details>
          <summary>История переносов · {history.length}</summary>
          <p className="ui-sub">Ваш часовой пояс · {zone}</p>
          <ol className="series-slots">
            {history.reverse().map((entry, i) => (
              <li key={i}>
                <small>
                  {typeof entry.at === "string" && stamp(entry.at, zone)}
                  {entry.series && " · Вместе с серией"}
                </small>
                <span>Было · {stamp(entry.from, zone)}</span>
                <strong>Стало · {stamp(entry.to, zone)}</strong>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
