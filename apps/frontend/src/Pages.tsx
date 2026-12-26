import { useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Archive,
  BookMarked,
  Bookmark,
  CalendarDays,
  CalendarPlus,
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  Clock3,
  Copy,
  EyeOff,
  LockKeyhole,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  UserPlus,
} from "lucide-react";
import {
  Avatar,
  Blank,
  Call,
  Heading,
  MonthSwitch,
  dateLabel,
  dates,
  dayKey,
  errorText,
  lessonStatuses,
  localTime,
  range,
  shortDate,
  sortedLessons,
  StudentName,
  useStudio,
  week,
  weekday,
  workStatuses,
  zoneLabel,
} from "./studio";
import { Illustration } from "./Illustration";
import { NewSeries, wasMoved } from "./series";
import { LearningLinks } from "./ProgressPage";
import { StudentBilling } from "./billing";
import { Mistakes } from "./mistakes";
import { StudentField } from "./StudentField";
import { LessonTrash, LessonTrashAction } from "./LessonTrash";
import { CopyDialog, type ProgramSource } from "./program/CopyProgram";
import { LessonOutline, OutlineEditor } from "./program/Outline";
import type { Lesson, State, Task } from "./types";

const active = (t: Task) =>
  t.reinforcing || ["draft", "incorrect", "returned"].includes(t.status);
function toCheck(t: Task) {
  return t.status === "submitted" || t.status === "incorrect";
}
function compareTasks(a: Task, b: Task) {
  return (
    Number(b.priority && active(b)) - Number(a.priority && active(a)) ||
    (a.due || "9999").localeCompare(b.due || "9999") ||
    a.id - b.id
  );
}
function ShortSession({ tasks }: { tasks: Task[] }) {
  const task = tasks.find((t) => t.priority && active(t));
  const { state } = useStudio();
  if (!task && !state.can_review_words) return null;
  return (
    <a
      className="ui-link ui-short-session"
      href={task ? "#homework/" + task.id : "#vocabulary/quick"}
    >
      У меня пять минут{!task && " · повторить слова"} <ArrowRight />
    </a>
  );
}
export function workItems(state: State) {
  const archived = new Set(
    state.students.filter((s) => s.archived).map((s) => s.id),
  );
  return state.tasks
    .filter(
      (t) =>
        t.homework &&
        (state.me?.teacher
          ? !archived.has(t.student) && toCheck(t)
          : active(t)),
    )
    .sort(compareTasks);
}
export function Missing() {
  return (
    <div className="ui-card">
      <Blank
        title="Страница недоступна"
        body="Возможно, ссылка устарела или страница закрыта."
      >
        <a className="ui-btn" href="#today">
          К расписанию
        </a>
      </Blank>
    </div>
  );
}
function AddLesson({
  student,
  date,
  month,
}: {
  student?: number;
  date?: string;
  month?: string;
}) {
  const { open } = useStudio();
  return (
    <>
      <button
        className="ui-btn ui-soft"
        onClick={() => open({ kind: "plan", student, month })}
      >
        <CalendarDays />
        План на месяц
      </button>
      <button
        className="ui-btn"
        onClick={() => open({ kind: "lesson", student, date })}
      >
        <Plus />
        Новое занятие
      </button>
    </>
  );
}
function Lessons({
  items,
  dayOnly = false,
  showStudent = true,
  reorder = false,
  program,
}: {
  items: Lesson[];
  dayOnly?: boolean;
  showStudent?: boolean;
  reorder?: boolean;
  program?: (lesson: Lesson) => void;
}) {
  const { state, open, save, notify, today } = useStudio();
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState("");
  const { teacher, timezone } = state.me;
  const future = items.filter(
    (l) =>
      !l.published &&
      l.status === "planned" &&
      Date.parse(l.start) > Date.now(),
  );
  async function swap(first: Lesson, second: Lesson) {
    if (moving) return;
    setMoving(true);
    setMoveError("");
    try {
      await save("swap", {
        first: first.id,
        second: second.id,
        first_revision: first.revision,
        second_revision: second.revision,
      });
      notify("Темы поменялись местами");
    } catch (e) {
      setMoveError(errorText(e));
    } finally {
      setMoving(false);
    }
  }
  return (
    <div className="ui-list">
      {moveError && (
        <p className="ui-error" role="alert">
          {moveError}
        </p>
      )}
      {items.map((lesson) => {
        const index = future.indexOf(lesson),
          day = dayKey(lesson.start, timezone),
          archived = state.students.some(
            (s) => s.id === lesson.student && s.archived,
          );
        return (
          <div
            className={program ? "ui-list-row program-row" : "ui-list-row"}
            key={lesson.id}
          >
            <a className="ui-lesson-row" href={"#lesson/" + lesson.id}>
              <span className="ui-time">
                {dayOnly
                  ? localTime(lesson.start, timezone)
                  : shortDate(day, today)}
                <small>
                  {dayOnly
                    ? lesson.duration + " мин"
                    : localTime(lesson.start, timezone)}
                </small>
              </span>
              <div className="ui-row-body">
                <strong>{lesson.title}</strong>
                <div className="ui-row ui-detail">
                  {teacher && showStudent && (
                    <StudentName student={lesson.student} at={lesson} />
                  )}
                  <span className={"ui-status is-" + lesson.status}>
                    {lessonStatuses[lesson.status]}
                  </span>
                  {teacher && wasMoved(lesson) && (
                    <span className="ui-status">Перенесено</span>
                  )}
                  {!lesson.published && (
                    <span className="ui-row">
                      <EyeOff size={13} />
                      Скрыто
                    </span>
                  )}
                </div>
              </div>
              {!teacher && <ChevronRight size={17} />}
            </a>
            {teacher && !archived && (
              <div className="ui-editors">
                {reorder && index >= 0 && future.length > 1 && (
                  <>
                    <button
                      className="ui-icon"
                      aria-label={"Переместить тему выше · " + lesson.title}
                      title="Переместить тему выше"
                      disabled={moving || index === 0}
                      onClick={() => swap(lesson, future[index - 1])}
                    >
                      <ArrowUp />
                    </button>
                    <button
                      className="ui-icon"
                      aria-label={"Переместить тему ниже · " + lesson.title}
                      title="Переместить тему ниже"
                      disabled={moving || index === future.length - 1}
                      onClick={() => swap(lesson, future[index + 1])}
                    >
                      <ArrowDown />
                    </button>
                  </>
                )}
                <button
                  className="ui-icon"
                  aria-label={"Изменить занятие · " + lesson.title}
                  title="Изменить занятие"
                  onClick={() => open({ kind: "lesson", lesson })}
                >
                  <Pencil />
                </button>
                <LessonTrashAction lesson={lesson} disabled={moving} />
              </div>
            )}
            {teacher && program && (
              <LessonOutline
                lesson={lesson}
                archived={archived}
                edit={program}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
function Tasks({ items }: { items: Task[] }) {
  const { state, today } = useStudio();
  const lessons = new Map(state.lessons.map((l) => [l.id, l]));
  return (
    <div className="ui-list">
      {[...items].sort(compareTasks).map((t) => (
        <a
          className="ui-task-row"
          key={t.id}
          href={t.homework ? "#homework/" + t.id : "#lesson/" + t.lesson}
        >
          <div className="ui-row-body">
            <div className="ui-detail">
              {state.me.teacher && (
                <>
                  <StudentName student={t.student} at={lessons.get(t.lesson)} />{" "}
                  ·{" "}
                </>
              )}
              {t.priority && (
                <span className="ui-status is-accepted">Главное</span>
              )}{" "}
              {lessons.get(t.lesson)?.title}
              {t.skill && " · " + t.skill}
            </div>
            <strong className="ui-clamp">{t.prompt}</strong>
            {state.me.teacher && t.first_answer && (
              <p className="ui-detail ui-clamp">
                {t.homework ? "Первая попытка дома" : "Первая попытка"} ·{" "}
                {t.first_answer}
              </p>
            )}
            {t.comment && (
              <p className="ui-detail ui-clamp">Комментарий · {t.comment}</p>
            )}
            <div className="ui-row ui-detail">
              <span className={"ui-status is-" + t.status}>
                {t.reinforcing ? "Закрепление" : workStatuses[t.status]}
              </span>
              {t.due && (
                <span className={t.due < today && active(t) ? "ui-late" : ""}>
                  {t.due === today
                    ? active(t)
                      ? "Сдать сегодня"
                      : "Срок сегодня"
                    : (t.due < today && active(t) ? "Срок прошёл · " : "До ") +
                      shortDate(t.due, today)}
                </span>
              )}
              {t.review && state.me.teacher && (
                <span className="ui-row">
                  <Sparkles size={14} />В разминке
                </span>
              )}
              {t.assisted && state.me.teacher && <span>Была подсказка</span>}
            </div>
          </div>
          <ChevronRight size={17} />
        </a>
      ))}
    </div>
  );
}
function Hero({ lesson }: { lesson?: Lesson }) {
  const { state, today, open } = useStudio();
  const { teacher, timezone } = state.me;
  const day = lesson ? dayKey(lesson.start, timezone) : "";
  const hasStudents = state.students.some((s) => !s.archived);
  const current = lesson && Date.parse(lesson.start) <= Date.now();
  const nextTask = !teacher && workItems(state)[0];
  return (
    <section className="ui-hero">
      <div className="ui-hero-copy">
        {lesson ? (
          <>
            <div className="ui-kicker">
              {current ? "Идёт занятие" : "Ближайшее занятие"}
            </div>
            <h2>{lesson.title}</h2>
            <div className="ui-row ui-hero-details">
              {teacher && (
                <strong>
                  <StudentName student={lesson.student} at={lesson} />
                </strong>
              )}
              <span className="ui-row">
                <Clock3 />
                {shortDate(day, today)}, {range(lesson, timezone)}
              </span>
              {!lesson.published && (
                <span className="ui-row">
                  <EyeOff />
                  Скрыто
                </span>
              )}
            </div>
            <div className="ui-row">
              <a href={"#lesson/" + lesson.id} className="ui-btn">
                Открыть урок
                <ArrowRight />
              </a>
              <Call url={lesson.call_url} />
            </div>
          </>
        ) : (
          <>
            <div className="ui-kicker">
              {teacher ? "Ваша студия" : "Мой английский"}
            </div>
            <h2>
              {teacher
                ? hasStudents
                  ? "Пора запланировать урок"
                  : "Первый урок начинается здесь"
                : nextTask
                  ? "Время для практики"
                  : "Пока нет новых занятий"}
            </h2>
            <p>
              {teacher
                ? hasStudents
                  ? "Выберите время и тему. Остальное можно подготовить позже."
                  : "Создайте профиль ученика и отправьте ему личную ссылку."
                : nextTask
                  ? "Вернитесь к заданиям в своём темпе."
                  : "Когда преподаватель добавит занятие, оно появится здесь."}
            </p>
            {teacher ? (
              <button
                className="ui-btn"
                onClick={() =>
                  open(hasStudents ? { kind: "lesson" } : { kind: "student" })
                }
              >
                {hasStudents ? (
                  <>
                    <CalendarPlus />
                    Запланировать урок
                  </>
                ) : (
                  <>
                    <UserPlus />
                    Добавить ученика
                  </>
                )}
              </button>
            ) : (
              nextTask && (
                <a href={"#homework/" + nextTask.id} className="ui-btn">
                  Открыть задание
                  <ArrowRight />
                </a>
              )
            )}
          </>
        )}
      </div>
      <Illustration mascot={state.mascot} />
    </section>
  );
}
export function Today() {
  const { state, today } = useStudio();
  const { teacher, timezone } = state.me;
  const items = sortedLessons(state.lessons).filter(
    (l) => !state.students.some((s) => s.id === l.student && s.archived),
  );
  const todayLessons = items.filter((l) => dayKey(l.start, timezone) === today);
  const upcoming = items.filter(
    (l) =>
      l.status === "planned" &&
      Date.parse(l.start) + l.duration * 60000 > Date.now(),
  );
  const tasks = workItems(state);
  const showToday = todayLessons.length > 0;
  return (
    <>
      <Heading
        title="Сегодня"
        kicker={
          dateLabel(today, { weekday: "long", day: "numeric", month: "long" }) +
          " · " +
          zoneLabel(timezone)
        }
      >
        {teacher && (
          <div className="ui-row">
            <a href="#billing" className="ui-link">
              Оплаты
            </a>
            <AddLesson />
          </div>
        )}
        {!teacher && <LearningLinks />}
      </Heading>
      <Hero lesson={upcoming[0]} />
      <div className="ui-split">
        <section className="ui-card">
          <div className="ui-between">
            <h2>{showToday ? "Расписание на сегодня" : "Ближайшие уроки"}</h2>
            <a href="#calendar" className="ui-link">
              {teacher ? "Календарь" : "Все уроки"}
              <ArrowRight />
            </a>
          </div>
          {items.length > 0 && (showToday || upcoming.length > 0) ? (
            <Lessons
              dayOnly={showToday}
              items={showToday ? todayLessons : upcoming.slice(0, 4)}
            />
          ) : (
            <Blank
              title="Расписание свободно"
              body="Здесь появятся запланированные встречи."
            />
          )}
        </section>
        <section className="ui-card">
          <div className="ui-between">
            <h2>{teacher ? "На проверку" : "Домашняя работа"}</h2>
            <a href="#work" className="ui-link">
              Все работы
              <ArrowRight />
            </a>
          </div>
          {!teacher && <ShortSession tasks={tasks} />}
          {tasks.length ? (
            <Tasks items={tasks.slice(0, 4)} />
          ) : (
            <Blank
              title={teacher ? "Всё проверено" : "Всё сделано"}
              body={
                teacher
                  ? "Когда ученик сдаст работу, вы увидите её здесь."
                  : "Сейчас нет заданий, которые нужно сдать."
              }
            />
          )}
        </section>
      </div>
    </>
  );
}
export function Students() {
  const { state, open, today } = useStudio();
  const [archived, archive] = useState(false);
  const [filter, search] = useState("");
  const items = state.students
    .filter(
      (s) =>
        s.archived === archived &&
        s.name.toLowerCase().includes(filter.trim().toLowerCase()),
    )
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  const upcoming = sortedLessons(state.lessons).filter(
    (l) =>
      l.status === "planned" &&
      Date.parse(l.start) + l.duration * 60000 > Date.now(),
  );
  return (
    <>
      <Heading title="Ученики">
        <button className="ui-btn" onClick={() => open({ kind: "student" })}>
          <UserPlus />
          Добавить ученика
        </button>
      </Heading>
      <section className="ui-card">
        <div className="ui-between">
          <div className="ui-toggle">
            <button aria-pressed={!archived} onClick={() => archive(false)}>
              Активные · {state.students.filter((s) => !s.archived).length}
            </button>
            <button aria-pressed={archived} onClick={() => archive(true)}>
              Архив
            </button>
          </div>
          <label className="ui-search">
            <Search size={17} />
            <input
              aria-label="Поиск по имени"
              value={filter}
              type="search"
              placeholder="Поиск по имени"
              onChange={(e) => search(e.target.value)}
            />
          </label>
        </div>
        {!items.length ? (
          <Blank
            title={
              filter
                ? "Никого не нашли"
                : archived
                  ? "Архив пуст"
                  : "Пока нет учеников"
            }
            body={
              filter
                ? "Попробуйте другое имя."
                : !archived
                  ? "Добавьте ученика, чтобы составить его программу."
                  : ""
            }
          />
        ) : (
          <div className="ui-list">
            {items.map((s) => {
              const lesson = upcoming.find((l) => l.student === s.id);
              return (
                <a
                  key={s.id}
                  className="ui-student-row"
                  href={"#student/" + s.id}
                >
                  <Avatar name={s.name} />
                  <div className="ui-row-body">
                    <div className="ui-row">
                      <strong>
                        <StudentName student={s} />
                      </strong>
                      {s.level && <span className="ui-level">{s.level}</span>}
                      {!!s.phrase_requests && !archived && (
                        <span className="ui-level">
                          Вопросов в словаре · {s.phrase_requests}
                        </span>
                      )}
                    </div>
                    <div className="ui-detail">
                      {!s.joined ? "Нет аккаунта · " : ""}
                      {s.timezone}
                    </div>
                  </div>
                  <span className="ui-sub ui-next">
                    {!archived &&
                      (lesson
                        ? shortDate(
                            dayKey(lesson.start, state.me.timezone),
                            today,
                          ) +
                          " · " +
                          localTime(lesson.start, state.me.timezone)
                        : "Нет занятий")}
                  </span>
                  <ChevronRight size={17} />
                </a>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}
export function StudentPage({ id, period }: { id: number; period?: string }) {
  const { state, today, open } = useStudio();
  const student = state.students.find((s) => s.id === id);
  // A refresh may move the last lesson out of this month. Keep both drafts
  // mounted against the original snapshot until the teacher chooses to close.
  const [outline, editOutline] = useState<Lesson>();
  const [copy, startCopy] = useState<ProgramSource>();
  const [all, setAll] = useState(false);
  const [month, change] = useState(
    period && /^\d{4}-(0[1-9]|1[0-2])$/.test(period)
      ? period
      : today.slice(0, 7),
  );
  if (!student) return <Missing />;
  const items = sortedLessons(state.lessons.filter((l) => l.student === id));
  const shown = all
    ? [...items].reverse()
    : items.filter((l) => dayKey(l.start, state.me.timezone).startsWith(month));
  const goal = state.plans.find(
    (p) => p.student === id && p.month === month,
  )?.goal;
  const tasks = state.tasks.filter((t) => t.student === id);
  const review = tasks.filter((t) => t.review);
  const homework = tasks.filter((t) => t.homework);
  const completed = items.filter((l) => l.status === "completed").length;
  return (
    <>
      <a href="#students" className="ui-link ui-back">
        <ArrowLeft />
        Ученики
      </a>
      <Heading
        title={<StudentName student={student} />}
        kicker={[
          student.archived ? "В архиве" : "",
          student.level,
          student.timezone,
        ]
          .filter(Boolean)
          .join(" · ")}
      >
        {!student.archived && !student.joined && (
          <button
            className="ui-btn"
            onClick={() => open({ kind: "invite", student })}
          >
            <UserPlus />
            Пригласить
          </button>
        )}
        {!student.archived && (
          <a className="ui-btn ui-soft" href={"#progress/" + student.id}>
            <ChartNoAxesCombined /> Прогресс
          </a>
        )}
        {!student.archived && student.joined && (
          <a className="ui-btn ui-soft" href={"#bookmarks/" + student.id}>
            <Bookmark /> Обсудить
          </a>
        )}
        <a className="ui-btn ui-soft" href={"#vocabulary/" + student.id}>
          <BookMarked />
          Словарь
          {!!student.phrase_requests && (
            <span aria-label="Вопросы без ответа">
              · {student.phrase_requests}
            </span>
          )}
        </a>
        <button
          className="ui-btn ui-soft"
          onClick={() => open({ kind: "student", student })}
        >
          <Settings2 />
          Профиль
        </button>
        <button
          className="ui-icon"
          title={student.archived ? "Восстановить" : "В архив"}
          aria-label={student.archived ? "Восстановить" : "В архив"}
          onClick={() => open({ kind: "archive", student })}
        >
          {student.archived ? <RotateCcw /> : <Archive />}
        </button>
      </Heading>
      <div className="ui-split">
        <div className="ui-stack">
          <section className="ui-card">
            <div className="ui-between">
              <div className="ui-toggle">
                <button aria-pressed={!all} onClick={() => setAll(false)}>
                  Программа
                </button>
                <button aria-pressed={all} onClick={() => setAll(true)}>
                  Все занятия
                </button>
              </div>
              {!all && <MonthSwitch month={month} change={change} />}
            </div>
            {!all && goal && (
              <div className="ui-goal">
                <div className="ui-kicker">Цель месяца</div>
                {goal}
              </div>
            )}
            {shown.length ? (
              <Lessons
                items={shown}
                program={all ? undefined : editOutline}
                reorder={!all && !student.archived}
                showStudent={false}
              />
            ) : (
              <Blank
                title={all ? "Пока нет занятий" : "Месяц пока свободен"}
                body={
                  !student.archived
                    ? "Запланируйте один урок или сразу несколько."
                    : ""
                }
              />
            )}
            {!student.archived && (
              <div className="ui-row ui-actions">
                {state.me.teacher && !all && shown.length > 0 && (
                  <button
                    className="ui-btn ui-soft"
                    onClick={() =>
                      startCopy({
                        lessons: shown,
                        student,
                        month,
                        goal,
                        showMonth: change,
                      })
                    }
                  >
                    <Copy /> Копировать программу
                  </button>
                )}
                <NewSeries student={student} />
                <AddLesson
                  student={id}
                  date={month === today.slice(0, 7) ? today : month + "-01"}
                  month={month}
                />
              </div>
            )}
          </section>
          {state.me.teacher && outline && (
            <OutlineEditor
              lesson={outline}
              close={() => editOutline(undefined)}
            />
          )}
          {state.me.teacher && copy && (
            <CopyDialog source={copy} close={() => startCopy(undefined)} />
          )}
          {state.me.teacher && <StudentBilling student={student} />}
          {state.me.teacher && <Mistakes student={student} />}
          <section className="ui-card">
            <h2>Домашние работы</h2>
            {homework.length ? (
              <Tasks items={homework} />
            ) : (
              <Blank
                title="Заданий пока нет"
                body="Их можно добавить со страницы урока."
              />
            )}
          </section>
        </div>
        <aside className="ui-stack">
          <section className="ui-card ui-note ui-stack">
            <div className="ui-row ui-kicker">
              <LockKeyhole />
              Только мне
            </div>
            <StudentField student={student} field="continuation" />
            <StudentField student={student} field="revision" />
            {review.length > 0 && (
              <div>
                <h3>В разминке</h3>
                <Tasks items={review} />
              </div>
            )}
            <StudentField student={student} field="notes" />
            <StudentField student={student} field="profession" />
            <StudentField student={student} field="interests" />
            <StudentField student={student} field="preferences" />
          </section>
          <section className="ui-card ui-stack">
            <StudentField student={student} field="goal" />
            <span className="ui-row ui-sub">
              <Check />
              Проведено уроков · {completed}
            </span>
            {student.link && <Call url={student.link} />}
          </section>
        </aside>
      </div>
    </>
  );
}
export function Calendar() {
  const { state, today } = useStudio();
  const { teacher, timezone } = state.me;
  const [month, change] = useState(today.slice(0, 7));
  const [day, pick] = useState("");
  const items = sortedLessons(state.lessons).filter((l) =>
    dayKey(l.start, timezone).startsWith(month),
  );
  const days = dates(month);
  const byDay = new Map<string, Lesson[]>();
  for (const lesson of items) {
    const key = dayKey(lesson.start, timezone);
    byDay.set(key, [...(byDay.get(key) ?? []), lesson]);
  }
  const shown = day ? (byDay.get(day) ?? []) : items;
  const goal = state.plans.find((p) => p.month === month)?.goal;
  return (
    <>
      <Heading title={teacher ? "Календарь" : "Мои уроки"} kicker={timezone}>
        {teacher && (
          <AddLesson
            date={day || (month === today.slice(0, 7) ? today : month + "-01")}
            month={month}
          />
        )}
      </Heading>
      <div className="ui-split ui-cal-layout">
        <section className="ui-card">
          <MonthSwitch
            month={month}
            change={(m) => {
              change(m);
              pick("");
            }}
          />
          <div className="ui-month">
            {week.map((d) => (
              <span key={d}>{d}</span>
            ))}
            {days.map((date, i) => {
              const count = (byDay.get(date) ?? []).filter(
                (l) => l.status !== "cancelled",
              ).length;
              return (
                <button
                  key={date}
                  style={
                    i === 0 ? { gridColumnStart: weekday(date) + 1 } : undefined
                  }
                  className={date === today ? "ui-today" : ""}
                  aria-label={dateLabel(date) + ", занятий " + count}
                  aria-pressed={date === day}
                  onClick={() => pick(day === date ? "" : date)}
                >
                  {i + 1}
                  <span className="ui-dot-row">
                    {Array.from({ length: Math.min(count, 3) }, (_, n) => (
                      <i key={n} />
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="ui-between">
            <button
              className="ui-link"
              onClick={() => {
                pick(today);
                change(today.slice(0, 7));
              }}
            >
              Сегодня
            </button>
            <button className="ui-link" onClick={() => pick("")}>
              Весь месяц
            </button>
          </div>
          {!teacher && goal && (
            <div className="ui-goal">
              <div className="ui-kicker">Цель месяца</div>
              {goal}
            </div>
          )}
          {teacher && <LessonTrash />}
        </section>
        <section className="ui-card">
          <div className="ui-between">
            <h2>
              {day
                ? dateLabel(day, {
                    day: "numeric",
                    month: "long",
                    weekday: "long",
                  })
                : "Занятия за месяц"}
            </h2>
            <span className="ui-level">{shown.length}</span>
          </div>
          {shown.length ? (
            <Lessons items={shown} dayOnly={!!day} />
          ) : (
            <Blank
              title="Занятий нет"
              body={
                day
                  ? "Попробуйте выбрать другой день."
                  : "Расписание этого месяца пока пустое."
              }
            />
          )}
        </section>
      </div>
    </>
  );
}
export function Work() {
  const { state } = useStudio();
  const { teacher } = state.me;
  const pending = workItems(state);
  const [tab, select] = useState<"all" | "pending" | "review">(
    pending.length ? "pending" : "all",
  );
  const items =
    tab === "pending"
      ? pending
      : state.tasks.filter((t) => (tab === "all" ? t.homework : t.review));
  return (
    <>
      <Heading title={teacher ? "Проверка" : "Мои работы"}>
        {!teacher && <LearningLinks />}
        {!teacher && <ShortSession tasks={pending} />}
      </Heading>
      <section className="ui-card">
        <div className="ui-toggle">
          <button
            aria-pressed={tab === "pending"}
            onClick={() => select("pending")}
          >
            {teacher ? "Проверить" : "В работе"} · {pending.length}
          </button>
          {teacher && (
            <button
              aria-pressed={tab === "review"}
              onClick={() => select("review")}
            >
              Разминка
            </button>
          )}
          <button aria-pressed={tab === "all"} onClick={() => select("all")}>
            Все
          </button>
        </div>
        {items.length ? (
          <Tasks items={items} />
        ) : (
          <Blank
            title={
              tab === "pending"
                ? "Всё готово"
                : tab === "review"
                  ? "Нет упражнений для разминки"
                  : "Домашних работ пока нет"
            }
            body={
              teacher
                ? "На странице занятия можно выбрать упражнение и дать его на дом."
                : "Новые упражнения появятся после назначения преподавателем."
            }
          />
        )}
      </section>
    </>
  );
}
