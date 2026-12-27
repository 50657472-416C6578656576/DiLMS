import { useEffect, useRef, useState } from "react";
import { requestId } from "../api";
import { useConfirmChange } from "../ClassConfirm";
import { useUnsavedChanges } from "../navigation";
import {
  addMonth,
  dateLabel,
  dayKey,
  FormActions,
  localTime,
  Modal,
  monthLabel,
  studentOption,
  useStudio,
  useSubmit,
} from "../studio";
import type { Lesson, Student } from "../types";
import { copyDate, lastDate, readOutline, snapshot } from "./fields";
import { OutlineFields, OutlineSummary } from "./Outline";

export type ProgramSource = {
  lessons: Lesson[];
  student: Student;
  month: string;
  goal?: string;
  showMonth: (month: string) => void;
};
type Preview = {
  name: string;
  student: number;
  timezone: string;
  month: string;
  goal: string;
  confirm: string;
  items: Pick<Lesson, "id" | "title" | "start" | "duration" | "outline">[];
};

function Slot({
  lesson,
  zone,
  month,
  checked,
  toggle,
}: {
  lesson: Lesson;
  zone: string;
  month: string;
  checked: boolean;
  toggle: () => void;
}) {
  const day = dayKey(lesson.start, zone);
  const suffix = "-" + lesson.id;
  return (
    <div className="program-slot ui-form">
      <label className="ui-check">
        <input
          type="checkbox"
          name={"include" + suffix}
          checked={checked}
          onChange={toggle}
        />
        {dateLabel(day)} · {lesson.title} · {lesson.duration} мин
        {lesson.status === "cancelled" && " · отменено"}
      </label>
      <div hidden={!checked}>
        <fieldset disabled={!checked} className="ui-form">
          <div className="ui-pair">
            <label>
              Новая дата
              <input
                key={month}
                name={"date" + suffix}
                type="date"
                required
                min={month + "-01"}
                max={lastDate(month)}
                defaultValue={copyDate(day, month)}
              />
            </label>
            <label>
              Начало
              <input
                type="time"
                required
                name={"time" + suffix}
                defaultValue={localTime(lesson.start, zone)}
              />
            </label>
          </div>
          <label>
            Тема урока
            <input
              name={"title" + suffix}
              maxLength={240}
              required
              defaultValue={lesson.title}
            />
          </label>
          <details>
            <summary>Адаптировать план урока</summary>
            <div className="ui-form">
              <OutlineFields lesson={lesson} suffix={suffix} />
            </div>
          </details>
        </fieldset>
      </div>
    </div>
  );
}

function Review({ preview, zone }: { preview: Preview; zone: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.scrollIntoView({ block: "start" });
  }, []);
  return (
    <div ref={ref} tabIndex={-1} className="ui-form program-preview">
      <div>
        <h3>
          {preview.name} · {monthLabel(preview.month)}
        </h3>
        <p className="ui-sub">
          Новых занятий · {preview.items.length} · {zone}
        </p>
      </div>
      {preview.goal && (
        <div className="ui-goal">
          <strong>Ученик сразу увидит цель месяца</strong>
          <p>{preview.goal}</p>
        </div>
      )}
      {preview.items.map((row) => (
        <div key={row.id} className="program-slot">
          <p className="ui-sub">
            {dateLabel(dayKey(row.start, zone))} · {localTime(row.start, zone)}{" "}
            · {row.duration} мин
          </p>
          <strong>{row.title}</strong>
          {preview.timezone !== zone && (
            <p className="ui-sub">
              У ученика · {dateLabel(dayKey(row.start, preview.timezone))} ·{" "}
              {localTime(row.start, preview.timezone)}
            </p>
          )}
          {row.outline && Object.keys(row.outline).length > 0 && (
            <OutlineSummary outline={row.outline} />
          )}
        </div>
      ))}
      <p className="ui-sub">
        Занятия будут скрыты до публикации. Планы уроков видны только
        преподавателю.
      </p>
    </div>
  );
}

export function CopyDialog({
  source,
  close,
}: {
  source: ProgramSource;
  close: () => void;
}) {
  const { state, save, notify, today } = useStudio();
  const [zone] = useState(state.me.timezone);
  const [request] = useState(requestId);
  const [target, setTarget] = useState(source.student.id);
  const [month, setMonth] = useState(() => {
    const current = today.slice(0, 7);
    const next = addMonth(source.month < current ? current : source.month, 1);
    return next > "2100-12" ? "2100-12" : next;
  });
  const [selected, select] = useState(
    () =>
      new Set(
        source.lessons.filter((l) => l.status !== "cancelled").map((l) => l.id),
      ),
  );
  const [copyGoal, setCopyGoal] = useState(false);
  const goals = useRef(new Map<string, string>());
  const goalKey = target + "/" + month;
  const [dirty, setDirty] = useState(false);
  useUnsavedChanges(dirty);
  const confirm = useConfirmChange();
  const [review, setReview] = useState<{ preview: Preview; data: object }>();
  const existingGoal = state.plans.some(
    (p) => p.student === target && p.month === month && p.goal,
  );
  const { submit, busy, error, clearError } = useSubmit(async (form) => {
    if (review) {
      await save("copy-program", {
        ...review.data,
        confirm: review.preview.confirm,
      });
      close();
      notify("Программа скопирована. Занятия скрыты от ученика");
      if (source.student.id === review.preview.student)
        source.showMonth(review.preview.month);
      location.hash =
        "student/" + review.preview.student + "/" + review.preview.month;
      return;
    }
    const data = {
      request_id: request,
      source_timezone: zone,
      source_month: source.month,
      source_student: source.student.id,
      student: target,
      month,
      ...(copyGoal && !existingGoal
        ? { copy_goal: true, source_goal: source.goal, goal: form.get("goal") }
        : {}),
      items: source.lessons
        .filter((l) => selected.has(l.id))
        .map((l) => ({
          ...snapshot(l),
          date: form.get("date-" + l.id),
          time: form.get("time-" + l.id),
          title: form.get("title-" + l.id),
          outline: readOutline(form, "-" + l.id),
        })),
    };
    const response = await save("copy-program", data);
    setReview({
      preview: (response as typeof response & { program_preview: Preview })
        .program_preview,
      data,
    });
  });
  async function cancel() {
    if (
      !busy &&
      (!dirty ||
        (await confirm("Закрыть без копирования и потерять изменения?")))
    )
      close();
  }
  return (
    <Modal
      title={review ? "Проверьте программу" : "Копировать программу"}
      onClose={cancel}
    >
      <form
        className="ui-form program-copy"
        onSubmit={submit}
        inert={busy}
        onChange={() => {
          setDirty(true);
          clearError();
        }}
      >
        <div hidden={!!review}>
          <fieldset className="ui-form" disabled={!!review}>
            <div>
              <strong>
                Из программы · {source.student.name} ·{" "}
                {monthLabel(source.month)}
              </strong>
              <p className="ui-sub">
                Копируются темы, планы и длительность. Блоки, ответы, заметки и
                ссылки на звонки останутся в исходных занятиях.
              </p>
            </div>
            <label>
              Кому
              <select
                name="student"
                value={target}
                required
                onChange={(e) => {
                  setTarget(Number(e.target.value));
                  setCopyGoal(false);
                }}
              >
                {state.students
                  .filter((s) => !s.archived)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {studentOption(state, s)}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              На какой месяц
              <input
                type="month"
                name="month"
                required
                value={month}
                min={today.slice(0, 7)}
                max="2100-12"
                placeholder="ГГГГ-ММ"
                pattern="(20[0-9][0-9]|2100)-(0[1-9]|1[0-2])"
                onChange={(e) => {
                  setMonth(e.target.value);
                  setCopyGoal(false);
                }}
              />
              <small>
                При смене месяца даты пересчитаются. Указано время студии ·{" "}
                {zone}
              </small>
            </label>
            {existingGoal ? (
              <p className="ui-sub">
                Цель на этот месяц уже задана и останется прежней.
              </p>
            ) : (
              source.goal && (
                <>
                  <label className="ui-check">
                    <input
                      type="checkbox"
                      name="copy_goal"
                      checked={copyGoal}
                      onChange={(e) => setCopyGoal(e.target.checked)}
                    />
                    Скопировать цель месяца. Ученик увидит её сразу.
                  </label>
                  {copyGoal && (
                    <label>
                      Цель месяца
                      <textarea
                        name="goal"
                        key={goalKey}
                        defaultValue={goals.current.get(goalKey) ?? source.goal}
                        onChange={(event) =>
                          goals.current.set(goalKey, event.target.value)
                        }
                        required
                        maxLength={5000}
                        rows={3}
                      />
                    </label>
                  )}
                </>
              )
            )}
            <div className="ui-between">
              <strong>
                Выбрано · {selected.size} из {source.lessons.length}
              </strong>
              <button
                type="button"
                className="ui-link"
                onClick={() => {
                  select(
                    selected.size === source.lessons.length
                      ? new Set()
                      : new Set(source.lessons.map((l) => l.id)),
                  );
                  clearError();
                }}
              >
                {selected.size === source.lessons.length
                  ? "Снять выделение"
                  : "Выбрать все"}
              </button>
            </div>
            {source.lessons.map((lesson) => (
              <Slot
                key={lesson.id}
                lesson={lesson}
                zone={zone}
                month={month}
                checked={selected.has(lesson.id)}
                toggle={() => {
                  const next = new Set(selected);
                  if (next.has(lesson.id)) next.delete(lesson.id);
                  else next.add(lesson.id);
                  select(next);
                }}
              />
            ))}
          </fieldset>
        </div>
        {review && <Review preview={review.preview} zone={zone} />}
        {review && (
          <button
            type="button"
            className="ui-link"
            onClick={() => {
              setReview(undefined);
              clearError();
            }}
          >
            Вернуться к изменениям
          </button>
        )}
        <FormActions busy={busy} error={error} onCancel={cancel}>
          {review ? "Создать скрытые занятия" : "Проверить программу"}
        </FormActions>
      </form>
    </Modal>
  );
}
