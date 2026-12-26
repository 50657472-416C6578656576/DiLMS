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
import { api, requestId } from "./api";
import { ChangePassword } from "./ChangePassword";
import { Series } from "./series";
import { LessonTrashAction } from "./LessonTrash";
import { useConfirmChange } from "./ClassConfirm";
import { useUnsavedChanges } from "./navigation";
import { SloganField } from "./Slogan";
import { lessonInstant, timeDifference } from "./timeDifference";
import {
  FormActions,
  Heading,
  Message,
  Modal,
  StudentName,
  studentOption,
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
function Duration({ value, lesson }: { value: number; lesson?: Lesson }) {
  const [minutes, setMinutes] = useState(String(value));
  const planned = lesson?.planned_minutes || 0;
  const delta = Number(minutes) - planned;
  return (
    <label>
      Длительность, мин
      <input
        name="duration"
        type="number"
        min="1"
        max="120"
        value={minutes}
        onChange={(event) => setMinutes(event.target.value)}
        required
      />
      {lesson && !!(planned || lesson.unestimated) && minutes && (
        <small role="status" className={delta < 0 ? "ui-error" : ""}>
          План блоков · {planned} мин ·{" "}
          {delta < 0
            ? "превышение на " + -delta + " мин"
            : "в запасе " + delta + " мин"}
          {!!lesson.unestimated && (
            <> · без оценки времени {lesson.unestimated}</>
          )}
        </small>
      )}
    </label>
  );
}
function StudentSelect({
  student,
  at,
  zone,
  onChange,
}: {
  student: number;
  at?: number | Lesson;
  zone: string;
  onChange?: (id: number) => void;
}) {
  const { state } = useStudio();
  const active = state.students.filter((s) => !s.archived);
  const available = active.some((s) => s.id === student);
  return (
    <label>
      Ученик
      <select
        name="student"
        value={available ? student : ""}
        onChange={(e) => onChange?.(Number(e.target.value))}
        required
        disabled={!onChange}
      >
        {!available && (
          <option value="" disabled>
            Ученик в архиве
          </option>
        )}
        {active.map((s) => (
          <option key={s.id} value={s.id}>
            {studentOption(state, s, at, zone)}
          </option>
        ))}
      </select>
      {!available && (
        <small>Выберите активного ученика или восстановите профиль.</small>
      )}
    </label>
  );
}
function Enrollment({ student }: { student?: Student }) {
  const { save, open, notify, state } = useStudio();
  const { submit, error, busy } = useSubmit(async (form) => {
    const fresh = await save("student", {
      ...Object.fromEntries(form),
      id: student?.id,
      profile_version: student?.profile_version,
    });
    if (student) {
      open(null);
      notify("Профиль обновлён");
      return;
    }
    const created = fresh.students.find((s) => s.id === fresh.created_id);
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
        <details className="ui-stack">
          <summary>Профессия, интересы и пожелания · только мне</summary>
          <label>
            Профессия
            <textarea
              rows={2}
              name="profession"
              defaultValue={student?.profession}
              maxLength={200}
            />
          </label>
          <label>
            Интересы
            <textarea
              name="interests"
              rows={2}
              defaultValue={student?.interests}
              maxLength={3000}
            />
          </label>
          <label>
            Пожелания к занятиям
            <textarea
              name="preferences"
              rows={2}
              defaultValue={student?.preferences}
              maxLength={3000}
            />
          </label>
        </details>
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
          Профиль{" "}
          <strong>
            <StudentName student={student.id} />
          </strong>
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
    await save("archive", { id: student.id, archived: !student.archived });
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
        <strong>
          <StudentName student={student.id} />
        </strong>
        <p>
          {student.archived
            ? "Профиль снова станет активным. Отменённые занятия нужно будет запланировать заново."
            : "Ученик потеряет доступ к кабинету. Все будущие запланированные занятия будут отменены и не восстановятся автоматически. История, работы и заметки сохранятся."}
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
  const [zone] = useState(state.me.timezone);
  const [creationId] = useState(requestId);
  const [moving, setMoving] = useState(false);
  const [edited, setEdited] = useState(false);
  const [day, setDay] = useState(() =>
    lesson ? dayKey(lesson.start, zone) : date || today,
  );
  const [time, setTime] = useState(() =>
    lesson ? localTime(lesson.start, zone) : "12:00",
  );
  const [studentId, setStudent] = useState(
    () =>
      lesson?.student ?? student ?? state.students.find((s) => !s.archived)!.id,
  );
  // Keep the original revision for edits, but allow a refreshed student zone
  // to update the badge while this dialog is open.
  const savedTime =
    lesson &&
    day === dayKey(lesson.start, zone) &&
    time === localTime(lesson.start, zone)
      ? state.lessons.find(
          (item) => item.id === lesson.id && item.start === lesson.start,
        )
      : undefined;
  const { submit, busy, error } = useSubmit(async (form) => {
    const result = await save("lesson", {
      ...Object.fromEntries(form),
      id: lesson?.id,
      request_id: lesson ? undefined : creationId,
      revision: lesson?.revision,
      student: studentId,
      source_timezone: zone,
      duration: Number(form.get("duration")),
      published: form.has("published"),
    });
    open(null);
    notify(lesson ? "Занятие обновлено" : "Занятие запланировано");
    if (!lesson && result.created_id)
      location.hash = "lesson/" + result.created_id;
  });
  const cancel = () => {
    if (!busy && !moving) open(null);
  };
  return (
    <Modal
      title={lesson ? "Настройки занятия" : "Новое занятие"}
      onClose={cancel}
    >
      <form
        className="ui-form"
        onSubmit={submit}
        onChange={() => setEdited(true)}
        inert={moving || busy}
      >
        <StudentSelect
          student={studentId}
          zone={zone}
          at={savedTime ?? lessonInstant(day, time, zone)}
          onChange={lesson ? undefined : setStudent}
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
            value={day}
            onChange={(event) => setDay(event.target.value)}
          />
        </label>
        <div className="ui-pair">
          <label>
            Начало
            <input
              type="time"
              required
              name="time"
              value={time}
              onChange={(event) => setTime(event.target.value)}
            />
          </label>
          <Duration
            value={lesson?.duration ?? state.duration}
            lesson={
              lesson &&
              state.lessons.find(
                (item) =>
                  item.id === lesson.id &&
                  item.material_id === lesson.material_id,
              )
            }
          />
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
        <FormActions error={error} busy={busy || moving} onCancel={cancel}>
          {lesson ? "Сохранить" : "Создать и открыть"}
        </FormActions>
      </form>
      {lesson && (
        <Series lesson={lesson} pending={busy} setMoving={setMoving} />
      )}
      {lesson && (
        <LessonTrashAction
          lesson={lesson}
          settings
          edited={edited}
          disabled={moving || busy}
        />
      )}
    </Modal>
  );
}
function MonthlyPlan({ student, month }: { student?: number; month?: string }) {
  const { state, open, save, notify, today } = useStudio();
  const [zone] = useState(state.me.timezone);
  const [plans] = useState(state.plans);
  const [studentId, setStudent] = useState(
    student ?? state.students.find((s) => !s.archived)!.id,
  );
  const [period, setPeriod] = useState(month || today.slice(0, 7));
  const [time, setTime] = useState("12:00");
  const [weekdays, select] = useState<number[]>([]);
  const [topics, setTopics] = useState<Record<string, string>>({});
  const [goals, setGoals] = useState<Record<string, string>>({});
  const confirm = useConfirmChange();
  const goalKey = studentId + "/" + period;
  const topicKey = (date: string) => studentId + "/" + date;
  const goal =
    plans.find((p) => p.student === studentId && p.month === period)?.goal ||
    "";
  const planned = /^(20[0-9]{2}|2100)-(0[1-9]|1[0-2])$/.test(period)
    ? dates(period).filter((day) => weekdays.includes(weekday(day)))
    : [];
  const pupil = state.students.find((s) => s.id === studentId);
  const meetings = planned.map((day) => lessonInstant(day, time, zone));
  const differences = pupil
    ? meetings.map((at) => timeDifference(pupil.timezone, zone, at)?.label)
    : [];
  const showDifferences = new Set(differences.filter(Boolean)).size > 1;
  const invalidDate =
    time && planned.find((_, i) => !Number.isFinite(meetings[i]));
  const changedGoals = Object.keys(goals);
  const changedTopics = Object.keys(topics).filter((key) => topics[key].trim());
  const dirty = Boolean(
    changedGoals.length || changedTopics.length || weekdays.length,
  );
  useUnsavedChanges(dirty);

  const { submit, error, busy } = useSubmit(async (form) => {
    const savedKeys = new Set(planned.map(topicKey));
    if (
      (changedGoals.some((key) => key !== goalKey) ||
        changedTopics.some((key) => !savedKeys.has(key))) &&
      !(await confirm(
        "Сохранить только выбранный план? Невыбранные темы и черновики других планов будут потеряны.",
      ))
    )
      return;
    await save("plan", {
      student: studentId,
      month: period,
      source_timezone: zone,
      previous_goal: goal,
      goal: form.get("goal"),
      weekdays: [...weekdays].sort(),
      time: form.get("time"),
      duration: Number(form.get("duration")),
      topics: planned.map(
        (day, i) => topics[topicKey(day)]?.trim() || "Урок " + (i + 1),
      ),
    });
    open(null);
    location.hash = "student/" + studentId + "/" + period;
    notify(
      planned.length
        ? "Занятия добавлены в программу"
        : "Цель месяца сохранена",
    );
  });
  const cancel = async () => {
    if (
      !busy &&
      (!dirty || (await confirm("Закрыть план без сохранения изменений?")))
    )
      open(null);
  };
  return (
    <Modal title="План на месяц" onClose={cancel}>
      <form className="ui-form" onSubmit={submit} inert={busy}>
        <StudentSelect
          student={studentId}
          onChange={setStudent}
          zone={zone}
          at={meetings[0]}
        />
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
            value={goals[goalKey] ?? goal}
            onChange={(event) => {
              const next = { ...goals, [goalKey]: event.target.value };
              if (next[goalKey] === goal) delete next[goalKey];
              setGoals(next);
            }}
            placeholder="Например, провести интервью на английском"
            maxLength={5000}
          />
          <small>
            Ученик увидит цель сразу. Подробные планы уроков можно заполнить в
            программе после сохранения.
          </small>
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
                <input
                  type="time"
                  required
                  name="time"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                />
              </label>
              <Duration value={state.duration} />
            </div>
            <p className="ui-sub ui-help">
              Ваш часовой пояс · {zone}
              {invalidDate ? (
                <>
                  <br />
                  Проверьте время на {dateLabel(invalidDate)}. При переводе
                  часов выберите другое время начала.
                </>
              ) : (
                showDifferences && (
                  <>
                    <br />
                    Разница во времени меняется в течение месяца. У имени
                    показана разница на первое занятие, у дат — на каждое.
                  </>
                )
              )}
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
                    {showDifferences && differences[i] && (
                      <small className="ui-time-difference">
                        {differences[i]}
                      </small>
                    )}
                  </span>
                  <input
                    value={topics[topicKey(date)] || ""}
                    maxLength={240}
                    placeholder={"Урок " + (i + 1)}
                    onChange={(e) =>
                      setTopics({ ...topics, [topicKey(date)]: e.target.value })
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
    panel.kind === "lesson" &&
    panel.lesson &&
    state.students.some((s) => s.id === panel.lesson?.student && s.archived)
  )
    return (
      <Modal title="Ученик в архиве" onClose={() => open(null)}>
        <div className="ui-form">
          <p>Чтобы изменить занятие, сначала восстановите профиль ученика.</p>
          <a
            className="ui-btn"
            href={"#student/" + panel.lesson.student}
            onClick={() => open(null)}
          >
            Открыть профиль
          </a>
        </div>
      </Modal>
    );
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
  const { state: current, save, notify } = useStudio();
  const [state, load] = useState(current);
  const { me } = state;
  const changed = current.me.settings_version !== me.settings_version;
  const { submit, busy, error, clearError } = useSubmit(async (form) => {
    const body: Record<string, unknown> = {
      settings_version: me.settings_version,
      name: form.get("name"),
      timezone: form.get("timezone"),
    };
    if (me.teacher)
      Object.assign(body, {
        studio: form.get("studio"),
        slogan: form.get("slogan"),
        messenger_url: form.get("messenger_url"),
        mascot: form.has("mascot"),
        voice_minutes: Number(form.get("voice_minutes")),
        duration: Number(form.get("duration")),
      });
    load(await save("settings", body));
    notify("Настройки сохранены");
  });
  return (
    <>
      <Heading title="Настройки" />
      <div className="ui-split">
        <form
          key={me.settings_version}
          inert={busy}
          className="ui-card ui-form"
          onSubmit={submit}
        >
          <h2>{me.teacher ? "Моя студия" : "Мой профиль"}</h2>
          {me.teacher && (
            <>
              <label>
                Название студии
                <input
                  name="studio"
                  required
                  defaultValue={state.studio}
                  maxLength={80}
                />
              </label>
              <SloganField
                value={state.slogan}
                original={state.default_slogan}
              />
              <label>
                Ссылка на мессенджер
                <input
                  type="url"
                  name="messenger_url"
                  defaultValue={state.messenger_url}
                  placeholder="https://"
                  maxLength={2048}
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-describedby="messenger-help"
                />
              </label>
              <small className="ui-help" id="messenger-help">
                Ученики увидят кнопку «Написать преподавателю», если указать
                HTTPS-ссылку на чат.
              </small>
            </>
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
              <label>
                Голосовой ответ, мин
                <input
                  name="voice_minutes"
                  type="number"
                  min={1}
                  max={10}
                  required
                  defaultValue={state.voice_minutes}
                  aria-describedby="voice-help"
                />
              </label>
              <small className="ui-help" id="voice-help">
                От 1 до 10 минут на один ответ в уроке или домашней работе. Уже
                отправленные записи сохранятся целиком.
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
          {changed ? (
            <>
              <Message error="Настройки уже изменились. При обновлении формы ваши несохранённые правки будут потеряны." />
              <button
                type="button"
                className="ui-btn"
                disabled={busy}
                onClick={() => {
                  clearError();
                  load(current);
                }}
              >
                Загрузить актуальные настройки
              </button>
            </>
          ) : (
            <>
              <Message error={error} />
              <button type="submit" className="ui-btn" disabled={busy}>
                {busy ? "Сохраняем…" : "Сохранить настройки"}
              </button>
            </>
          )}
        </form>
        <aside className="ui-card ui-stack">
          <span className="ui-kicker">
            {me.teacher ? "Преподаватель" : "Ученик"}
          </span>
          <strong>{me.username}</strong>
          {me.teacher && (
            <a className="ui-btn ui-soft" href="#drafts">
              Материалы из чата
            </a>
          )}
          <ChangePassword username={me.username} notify={notify} />
          <button className="ui-btn ui-soft" onClick={logout}>
            Выйти из аккаунта
          </button>
        </aside>
      </div>
    </>
  );
}
