import { useState } from "react";
import {
  CalendarDays,
  Check,
  Copy,
  Link2,
  LockKeyhole,
  Plus,
  UserPlus,
} from "lucide-react";
import { api } from "./api";
import {
  FormActions,
  Heading,
  Message,
  Modal,
  Timezone,
  dateLabel,
  dates,
  dayKey,
  lessonStatuses,
  localTime,
  monthLabel,
  useStudio,
  useSubmit,
  week,
  weekday,
  type DialogData,
} from "./studio";
import type { Lesson, Student } from "./types";

function LinkField({
  value = "",
  override = false,
}: {
  value?: string;
  override?: boolean;
}) {
  return (
    <label>
      Ссылка на встречу
      <input
        type="url"
        pattern="https://.+"
        name="link"
        defaultValue={value}
        placeholder="https://"
        maxLength={2048}
      />
      <small>
        {override
          ? "Оставьте пустым, чтобы использовать ссылку из профиля ученика."
          : "Будет доступна на занятиях, для которых не указана другая ссылка."}
      </small>
    </label>
  );
}
function Duration({ value }: { value: number }) {
  return (
    <label>
      Длительность, мин
      <input
        name="duration"
        type="number"
        min="1"
        max="120"
        defaultValue={value}
        required
      />
    </label>
  );
}
function StudentSelect({
  student,
  disabled = false,
}: {
  student?: number;
  disabled?: boolean;
}) {
  const { state } = useStudio();
  return (
    <label>
      Ученик
      <select
        name="student"
        defaultValue={student}
        required
        disabled={disabled}
      >
        {state.students
          .filter((s) => !s.archived || s.id === student)
          .map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
      </select>
    </label>
  );
}
function Enrollment({ student }: { student?: Student }) {
  const { save, open, notify, state } = useStudio();
  const { submit, error, busy } = useSubmit(async (form) => {
    const fresh = await save("student", {
      ...Object.fromEntries(form),
      id: student?.id,
    });
    if (student) {
      open(null);
      notify("Профиль обновлён");
      return;
    }
    const created = fresh.students
      .filter((s) => !state.students.some((old) => old.id === s.id))
      .sort((a, b) => b.id - a.id)[0];
    if (!created) {
      open(null);
      notify("Ученик добавлен");
      return;
    }
    location.hash = "student/" + created.id;
    open({ kind: "invite", student: created });
  });
  const cancel = () => {
    if (!busy) open(null);
  };
  return (
    <Modal
      title={student ? "Профиль ученика" : "Новый ученик"}
      onClose={cancel}
    >
      <form className="ui-form" onSubmit={submit}>
        <div className="ui-pair ui-name-pair">
          <label>
            Имя
            <input
              name="name"
              required
              maxLength={80}
              defaultValue={student?.name}
              autoComplete="off"
              placeholder="Например, Анна"
            />
          </label>
          <label>
            Уровень
            <select name="level" defaultValue={student?.level || ""}>
              <option value="">Не указан</option>
              {["A1", "A2", "B1", "B2", "C1", "C2"].map((level) => (
                <option key={level}>{level}</option>
              ))}
            </select>
          </label>
        </div>
        <Timezone value={student?.timezone ?? state.me.timezone} />
        <label>
          Цель обучения
          <textarea
            name="goal"
            rows={2}
            defaultValue={student?.goal}
            placeholder="Что хочется уметь по-английски?"
            maxLength={5000}
          />
        </label>
        <LinkField value={student?.link} />
        <label className="ui-private">
          <span className="ui-row">
            <LockKeyhole />
            Личные заметки
          </span>
          <textarea
            rows={2}
            name="notes"
            defaultValue={student?.notes}
            placeholder="Видны только преподавателю"
            maxLength={12000}
          />
        </label>
        <FormActions busy={busy} error={error} onCancel={cancel}>
          {student ? (
            "Сохранить"
          ) : (
            <>
              <UserPlus />
              Добавить ученика
            </>
          )}
        </FormActions>
      </form>
    </Modal>
  );
}
function Invite({ student, token }: { student: Student; token?: string }) {
  const { open } = useStudio();
  const [code, setCode] = useState(token);
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const { submit, busy, error } = useSubmit(async () => {
    const data = await api<{ token: string }>("invite", {
      student: student.id,
    });
    setCode(data.token);
  });
  const url = code
    ? location.origin + "/#invite/" + encodeURIComponent(code)
    : "";
  const cancel = () => {
    if (!busy) open(null);
  };
  return (
    <Modal title="Приглашение ученика" onClose={cancel}>
      <div className="ui-form">
        <p>
          Профиль <strong>{student.name}</strong>
        </p>
        {url ? (
          <>
            <p>
              Передайте ссылку лично ученику. При первом входе он выберет логин
              и пароль. Ссылка действует 7 дней и работает один раз.
            </p>
            <label>
              Личная ссылка
              <input
                readOnly
                onFocus={(event) => event.target.select()}
                value={url}
              />
            </label>
            <button
              className="ui-btn"
              type="button"
              onClick={async (event) => {
                const input =
                  event.currentTarget.parentElement?.querySelector("input");
                try {
                  await navigator.clipboard.writeText(url);
                  setCopied(true);
                } catch {
                  input?.select();
                  setManual(true);
                }
              }}
            >
              {copied ? (
                <>
                  <Check />
                  Скопировано
                </>
              ) : (
                <>
                  <Copy />
                  Скопировать ссылку
                </>
              )}
            </button>
            {manual && !copied && (
              <p className="ui-sub">
                Не удалось скопировать автоматически. Скопируйте выделенную
                ссылку вручную.
              </p>
            )}
            <button className="ui-link" onClick={cancel}>
              Готово
            </button>
          </>
        ) : (
          <form className="ui-form" onSubmit={submit}>
            <p className="ui-sub">
              Создайте одноразовую ссылку для входа. Ранее отправленное
              приглашение перестанет действовать.
            </p>
            <FormActions busy={busy} error={error} onCancel={cancel}>
              <Link2 />
              Создать ссылку
            </FormActions>
          </form>
        )}
      </div>
    </Modal>
  );
}
function Archive({ student }: { student: Student }) {
  const { save, open, notify } = useStudio();
  const { submit, busy, error } = useSubmit(async () => {
    const { id, name, level, goal, link, timezone, notes } = student;
    await save("student", {
      id,
      name,
      level,
      goal,
      link,
      timezone,
      notes,
      archived: !student.archived,
    });
    open(null);
    notify(student.archived ? "Профиль восстановлен" : "Ученик в архиве");
  });
  const cancel = () => {
    if (!busy) open(null);
  };
  return (
    <Modal
      title={student.archived ? "Вернуть ученика?" : "Перенести в архив?"}
      onClose={cancel}
    >
      <form className="ui-form" onSubmit={submit}>
        <p>
          {student.name}{" "}
          {student.archived
            ? "сможет снова заходить в свой кабинет."
            : "потеряет доступ к кабинету. История занятий, работы и заметки сохранятся."}
        </p>
        <FormActions busy={busy} error={error} onCancel={cancel}>
          {student.archived ? "Восстановить" : "В архив"}
        </FormActions>
      </form>
    </Modal>
  );
}
function LessonForm({
  lesson,
  date,
  student,
}: {
  lesson?: Lesson;
  date?: string;
  student?: number;
}) {
  const { state, open, save, notify, today } = useStudio();
  const zone = state.me.timezone;
  const { submit, busy, error } = useSubmit(async (form) => {
    const result = await save("lesson", {
      ...Object.fromEntries(form),
      id: lesson?.id,
      student: lesson?.student || Number(form.get("student")),
      duration: Number(form.get("duration")),
      published: form.has("published"),
    });
    open(null);
    notify(lesson ? "Занятие обновлено" : "Занятие запланировано");
    if (!lesson) {
      const created = result.lessons
        .filter((l) => !state.lessons.some((old) => old.id === l.id))
        .sort((a, b) => b.id - a.id)[0];
      if (created) location.hash = "lesson/" + created.id;
    }
  });
  const cancel = () => {
    if (!busy) open(null);
  };
  return (
    <Modal
      title={lesson ? "Настройки занятия" : "Новое занятие"}
      onClose={cancel}
    >
      <form className="ui-form" onSubmit={submit}>
        <StudentSelect
          student={lesson?.student || student}
          disabled={!!lesson}
        />
        <label>
          Тема урока
          <input
            required
            name="title"
            defaultValue={lesson?.title}
            maxLength={240}
            placeholder="Например, Talking about work"
          />
        </label>
        <label>
          Дата
          <input
            type="date"
            min="2000-01-01"
            max="2100-12-31"
            name="date"
            required
            defaultValue={lesson ? dayKey(lesson.start, zone) : date || today}
          />
        </label>
        <div className="ui-pair">
          <label>
            Начало
            <input
              type="time"
              required
              name="time"
              defaultValue={lesson ? localTime(lesson.start, zone) : "12:00"}
            />
          </label>
          <Duration value={lesson?.duration ?? state.duration} />
        </div>
        <p className="ui-sub ui-help">Ваш часовой пояс · {zone}</p>
        <LinkField value={lesson?.link} override />
        <label>
          Статус
          <select name="status" defaultValue={lesson?.status || "planned"}>
            {Object.entries(lessonStatuses).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="ui-check">
          <input
            type="checkbox"
            name="published"
            defaultChecked={lesson?.published ?? true}
          />
          Показывать занятие ученику
        </label>
        <FormActions error={error} busy={busy} onCancel={cancel}>
          {lesson ? "Сохранить" : "Создать и открыть"}
        </FormActions>
      </form>
    </Modal>
  );
}
function MonthlyPlan({ student, month }: { student?: number; month?: string }) {
  const { state, open, save, notify, today } = useStudio();
  const [studentId, setStudent] = useState(
    student ?? state.students.find((s) => !s.archived)!.id,
  );
  const [period, setPeriod] = useState(month || today.slice(0, 7));
  const [weekdays, select] = useState<number[]>([]);
  const [topics, setTopics] = useState<Record<string, string>>({});
  const goal =
    state.plans.find((p) => p.student === studentId && p.month === period)
      ?.goal || "";
  const planned = /^(20[0-9]{2}|2100)-(0[1-9]|1[0-2])$/.test(period)
    ? dates(period).filter((day) => weekdays.includes(weekday(day)))
    : [];
  const { submit, error, busy } = useSubmit(async (form) => {
    await save("plan", {
      student: studentId,
      month: period,
      goal: form.get("goal"),
      weekdays: [...weekdays].sort(),
      time: form.get("time"),
      duration: Number(form.get("duration")),
      topics: planned.map((day, i) => topics[day]?.trim() || "Урок " + (i + 1)),
    });
    open(null);
    location.hash = "student/" + studentId + "/" + period;
    notify(
      planned.length
        ? "Занятия добавлены в программу"
        : "Цель месяца сохранена",
    );
  });
  const cancel = () => {
    if (!busy) open(null);
  };
  return (
    <Modal title="План на месяц" onClose={cancel}>
      <form className="ui-form" onSubmit={submit}>
        <label>
          Ученик
          <select
            value={studentId}
            onChange={(e) => setStudent(Number(e.target.value))}
          >
            {state.students
              .filter((s) => !s.archived)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Месяц
          <input
            type="month"
            min="2000-01"
            max="2100-12"
            placeholder="ГГГГ-ММ"
            pattern="(20[0-9][0-9]|2100)-(0[1-9]|1[0-2])"
            required
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
          />
        </label>
        <label>
          Цель месяца
          <textarea
            name="goal"
            rows={2}
            key={studentId + "-" + period}
            defaultValue={goal}
            placeholder="Например, провести интервью на английском"
            maxLength={5000}
          />
        </label>
        <fieldset className="ui-days">
          <legend>Дни новых занятий</legend>
          {week.map((label, i) => (
            <button
              type="button"
              key={label}
              aria-pressed={weekdays.includes(i)}
              onClick={() =>
                select((w) =>
                  w.includes(i) ? w.filter((d) => d !== i) : [...w, i],
                )
              }
            >
              {label}
            </button>
          ))}
        </fieldset>
        {planned.length ? (
          <>
            <div className="ui-pair">
              <label>
                Начало
                <input type="time" required name="time" defaultValue="12:00" />
              </label>
              <Duration value={state.duration} />
            </div>
            <p className="ui-sub ui-help">
              Ваш часовой пояс · {state.me.timezone}
            </p>
            <div className="ui-between">
              <strong>{monthLabel(period)}</strong>
              <span>Занятий · {planned.length}</span>
            </div>
            <p className="ui-sub">
              Новые занятия появятся только у вас. В настройках каждого урока
              можно открыть его ученику.
            </p>
            <div className="ui-topics">
              {planned.map((date, i) => (
                <label key={date}>
                  <span>
                    {dateLabel(date, { day: "2-digit", weekday: "short" })}
                  </span>
                  <input
                    value={topics[date] || ""}
                    maxLength={240}
                    placeholder={"Урок " + (i + 1)}
                    onChange={(e) =>
                      setTopics({ ...topics, [date]: e.target.value })
                    }
                  />
                </label>
              ))}
            </div>
          </>
        ) : (
          <>
            <input type="hidden" name="time" value="12:00" />
            <input type="hidden" name="duration" value={state.duration} />
            <p className="ui-sub">
              Выберите дни недели, чтобы добавить встречи. Если нужна только
              цель месяца, оставьте дни пустыми.
            </p>
          </>
        )}
        <FormActions busy={busy} error={error} onCancel={cancel}>
          {planned.length ? (
            <>
              <CalendarDays />
              Создать занятия
            </>
          ) : (
            "Сохранить цель"
          )}
        </FormActions>
      </form>
    </Modal>
  );
}
export function Panel({ panel }: { panel: DialogData }) {
  const { state, open } = useStudio();
  if (
    (panel.kind === "lesson" || panel.kind === "plan") &&
    !state.students.some((s) => !s.archived) &&
    !(panel.kind === "lesson" && panel.lesson)
  )
    return (
      <Modal title="Сначала добавьте ученика" onClose={() => open(null)}>
        <div className="ui-form">
          <p>Для нового занятия понадобится активный профиль ученика.</p>
          <button className="ui-btn" onClick={() => open({ kind: "student" })}>
            <Plus />
            Добавить ученика
          </button>
        </div>
      </Modal>
    );
  switch (panel.kind) {
    case "student":
      return <Enrollment student={panel.student} />;
    case "invite":
      return <Invite student={panel.student} token={panel.token} />;
    case "lesson":
      return <LessonForm {...panel} />;
    case "archive":
      return <Archive student={panel.student} />;
    case "plan":
      return <MonthlyPlan {...panel} />;
  }
}
export function Settings({ logout }: { logout: () => void }) {
  const { state, save, notify } = useStudio();
  const { me } = state;
  const { submit, busy, error } = useSubmit(async (form) => {
    const body: Record<string, unknown> = {
      name: form.get("name"),
      timezone: form.get("timezone"),
    };
    if (me.teacher)
      Object.assign(body, {
        studio: form.get("studio"),
        mascot: form.has("mascot"),
        duration: Number(form.get("duration")),
      });
    await save("settings", body);
    notify("Настройки сохранены");
  });
  return (
    <>
      <Heading title="Настройки" />
      <div className="ui-split">
        <form className="ui-card ui-form" onSubmit={submit}>
          <h2>{me.teacher ? "Моя студия" : "Мой профиль"}</h2>
          {me.teacher && (
            <label>
              Название студии
              <input
                name="studio"
                required
                defaultValue={state.studio}
                maxLength={80}
              />
            </label>
          )}
          <label>
            Ваше имя
            <input name="name" required defaultValue={me.name} maxLength={80} />
          </label>
          <Timezone value={me.timezone} />
          {me.teacher && (
            <>
              <Duration value={state.duration} />
              <small className="ui-help">
                Длительность по умолчанию для новых занятий.
              </small>
              <label className="ui-check">
                <input
                  type="checkbox"
                  name="mascot"
                  defaultChecked={state.mascot}
                />
                Показывать панду в интерфейсе
              </label>
            </>
          )}
          <Message error={error} />
          <button type="submit" className="ui-btn" disabled={busy}>
            {busy ? "Сохраняем…" : "Сохранить настройки"}
          </button>
        </form>
        <aside className="ui-card ui-stack">
          <span className="ui-kicker">
            {me.teacher ? "Преподаватель" : "Ученик"}
          </span>
          <strong>{me.username}</strong>
          <button className="ui-btn ui-soft" onClick={logout}>
            Выйти из аккаунта
          </button>
        </aside>
      </div>
    </>
  );
}
