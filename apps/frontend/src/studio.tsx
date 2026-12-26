import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";
import {
  ChevronLeft,
  ChevronRight,
  X,
  Video,
  ArrowUpRight,
  Eye,
  EyeOff,
} from "lucide-react";
import type { Lesson, State, Me, Student, WorkStatus } from "./types";
import { ApiError } from "./api";
import { formatDifference, timeDifference } from "./timeDifference";

export type SignedIn = State & { me: Me };
export type DialogData =
  | { kind: "student"; student?: Student }
  | { kind: "plan"; student?: number; month?: string }
  | { kind: "lesson"; lesson?: Lesson; date?: string; student?: number }
  | { kind: "invite"; student: Student; token?: string }
  | { kind: "archive"; student: Student };
export type StudioContext = {
  state: SignedIn;
  open: (panel: DialogData | null) => void;
  notify: (message: string) => void;
  save: (path: string, body: object) => Promise<SignedIn>;
  refresh: () => Promise<void>;
  today: string;
};
export const Studio = createContext<StudioContext | null>(null);
export function useStudio() {
  const value = useContext(Studio);
  if (!value) throw Error("Missing Studio");
  return value;
}
export const lessonStatuses = {
  planned: "Запланирован",
  completed: "Проведён",
  cancelled: "Отменён",
  missed: "Пропущен",
};
export const workStatuses: Record<WorkStatus, string> = {
  draft: "В работе",
  submitted: "На проверке",
  correct: "Верно",
  incorrect: "Есть ошибка",
  returned: "На доработке",
  accepted: "Принято",
};
export const week = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
export const two = (n: number) => String(n).padStart(2, "0");
const dayFormatters = new Map<string, Intl.DateTimeFormat>();
export function dayKey(iso: string | Date, timeZone: string) {
  if (!dayFormatters.has(timeZone))
    dayFormatters.set(
      timeZone,
      new Intl.DateTimeFormat("en-CA", {
        timeZone,
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      }),
    );
  const parts = dayFormatters.get(timeZone)!.formatToParts(new Date(iso));
  const get = (k: string) => parts.find((p) => p.type === k)?.value;
  return [get("year"), get("month"), get("day")].join("-");
}
export function localTime(iso: string | Date, timeZone: string) {
  return new Date(iso).toLocaleTimeString("ru-RU", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
  });
}
export function range(lesson: Lesson, zone: string) {
  return (
    localTime(lesson.start, zone) +
    "–" +
    localTime(
      new Date(Date.parse(lesson.start) + lesson.duration * 60000),
      zone,
    )
  );
}
export function dateLabel(
  ymd: string,
  opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" },
) {
  return new Date(ymd + "T12:00:00Z").toLocaleDateString("ru-RU", {
    ...opts,
    timeZone: "UTC",
  });
}
export function shortDate(ymd: string, today: string) {
  if (ymd === today) return "Сегодня";
  return dateLabel(ymd, {
    day: "numeric",
    month: "short",
    year: ymd.slice(0, 4) !== today.slice(0, 4) ? "numeric" : undefined,
  });
}
export function monthLabel(month: string) {
  const label = dateLabel(month + "-01", {
    month: "long",
    year: "numeric",
  }).replace(/\s*г\.$/, "");
  return label.charAt(0).toUpperCase() + label.slice(1);
}
export function addMonth(month: string, inc: number) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + inc, 1)).toISOString().slice(0, 7);
}
export function dates(month: string) {
  const [y, m] = month.split("-").map(Number);
  return Array.from(
    { length: new Date(Date.UTC(y, m, 0)).getUTCDate() },
    (_, i) => month + "-" + two(i + 1),
  );
}
export function weekday(day: string) {
  return (new Date(day + "T12:00:00Z").getUTCDay() + 6) % 7;
}
function studentLabel(
  state: SignedIn,
  student: Student | number,
  at?: Lesson | number,
  teacherZone = state.me.timezone,
) {
  const person =
    typeof student === "number"
      ? state.students.find((s) => s.id === student)
      : student;
  const name = person?.name ?? "";
  if (!person || !state.me.teacher) return { name };
  // Saved dates use the same time-zone rules as the scheduling service.
  // The browser supplies an immediate preview before a date is saved.
  const lesson = typeof at === "object" ? at : undefined;
  if (teacherZone === state.me.timezone) {
    if (at === undefined && person.time_difference !== undefined)
      return { name, difference: formatDifference(person.time_difference) };
    if (lesson?.student === person.id && lesson.time_difference !== undefined)
      return { name, difference: formatDifference(lesson.time_difference) };
  }
  const difference = timeDifference(
    person.timezone,
    teacherZone,
    typeof at === "number" ? at : lesson?.start,
  );
  return { name, difference };
}

// Native option elements only support plain text.
export function studentOption(
  state: SignedIn,
  student: Student | number,
  at?: Lesson | number,
  teacherZone = state.me.timezone,
) {
  const { name, difference } = studentLabel(state, student, at, teacherZone);
  return difference
    ? name + (at === undefined ? " · сейчас " : " · ") + difference.label
    : name;
}

export function StudentName({
  student,
  at,
}: {
  student: Student | number;
  at?: Lesson;
}) {
  const { state } = useStudio();
  const { name, difference } = studentLabel(state, student, at);
  if (!difference) return <>{name}</>;
  const hint =
    (at
      ? "Разница с вашим временем в начале занятия"
      : "Разница с вашим временем сейчас") +
    " · " +
    difference.label;
  return (
    <span className="ui-person">
      <span>{name}</span>{" "}
      <span
        className="ui-time-difference"
        data-time-difference={difference.minutes}
        title={hint}
        role="img"
        aria-label={hint}
      >
        {difference.label}
      </span>
    </span>
  );
}
export const sortedLessons = (lessons: Lesson[]) =>
  [...lessons].sort((a, b) => a.start.localeCompare(b.start));
export const zoneLabel = (zone: string) =>
  zone.split("/").pop()?.replaceAll("_", " ");
export function errorText(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : "Нет связи с сервером. Проверьте подключение и повторите попытку.";
}
export function useSubmit(handler: (form: FormData) => Promise<void>) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await handler(new FormData(event.currentTarget));
    } catch (e) {
      setError(errorText(e));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return { error, busy, submit, clearError: () => setError("") };
}
export function Message({ error }: { error: string }) {
  return error ? (
    <p className="ui-error" role="alert">
      {error}
    </p>
  ) : null;
}
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="ui-modal"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="ui-between ui-modal-head">
        <h2 id={heading}>{title}</h2>
        <button
          className="ui-icon"
          type="button"
          onClick={onClose}
          aria-label="Закрыть"
        >
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function FormActions({
  error,
  busy,
  onCancel,
  children,
}: {
  error: string;
  busy: boolean;
  onCancel?: () => void;
  children: ReactNode;
}) {
  return (
    <>
      <Message error={error} />
      <div className="ui-form-foot">
        {onCancel && (
          <button
            type="button"
            className="ui-btn ui-soft"
            disabled={busy}
            onClick={onCancel}
          >
            Отмена
          </button>
        )}
        <button type="submit" className="ui-btn" disabled={busy}>
          {busy ? "Сохраняем…" : children}
        </button>
      </div>
    </>
  );
}
export function Timezone({ value }: { value: string }) {
  const list = useRef(
    Array.from(
      new Set([
        value,
        "UTC",
        "Europe/Moscow",
        "Asia/Almaty",
        "Asia/Shanghai",
        "Europe/London",
        "America/New_York",
        ...(Intl.supportedValuesOf?.("timeZone") ?? []),
      ]),
    ),
  );
  return (
    <label>
      Часовой пояс
      <select name="timezone" defaultValue={value} required>
        {list.current.map((zone) => (
          <option key={zone} value={zone}>
            {zone.replaceAll("_", " ")}
          </option>
        ))}
      </select>
    </label>
  );
}
export function Password({
  create = false,
  name = "password",
  label = create ? "Придумайте пароль" : "Пароль",
}: {
  create?: boolean;
  name?: string;
  label?: string;
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const hint = create && name !== "confirm_password";
  const toggle = visible ? "Скрыть" : "Показать";
  return (
    <div className="ui-password-field">
      <label htmlFor={id}>{label}</label>
      <span className="ui-pass">
        <input
          id={id}
          name={name}
          type={visible ? "text" : "password"}
          required
          maxLength={128}
          minLength={create ? 10 : 1}
          autoComplete={create ? "new-password" : "current-password"}
          aria-describedby={hint ? id + "-hint" : undefined}
          autoCapitalize="none"
          spellCheck={false}
        />
        <button
          type="button"
          className="ui-icon"
          onClick={() => setVisible(!visible)}
          aria-label={
            toggle +
            (name === "password" ? " пароль" : " значение поля «" + label + "»")
          }
          aria-controls={id}
        >
          {visible ? <EyeOff /> : <Eye />}
        </button>
      </span>
      {hint && <small id={id + "-hint"}>От 10 до 128 символов</small>}
    </div>
  );
}
export function Brand({ title }: { title: string }) {
  return (
    <span className="ui-brand">
      <img src="/book.svg" width="36" height="36" alt="" />
      <span>{title || "DiLMS"}</span>
    </span>
  );
}
export function Avatar({ name }: { name: string }) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join("")
    .toUpperCase();
  return (
    <span
      aria-hidden
      className={"ui-avatar ui-hue-" + (name.charCodeAt(0) % 4)}
    >
      {initials}
    </span>
  );
}
export function MonthSwitch({
  month,
  change,
}: {
  month: string;
  change: (month: string) => void;
}) {
  return (
    <div className="ui-month-switch">
      <button
        className="ui-icon"
        type="button"
        aria-label="Предыдущий месяц"
        disabled={month <= "2000-01"}
        onClick={() => change(addMonth(month, -1))}
      >
        <ChevronLeft />
      </button>
      <strong aria-live="polite">{monthLabel(month)}</strong>
      <button
        className="ui-icon"
        type="button"
        aria-label="Следующий месяц"
        disabled={month >= "2100-12"}
        onClick={() => change(addMonth(month, 1))}
      >
        <ChevronRight />
      </button>
    </div>
  );
}
export function Call({ url }: { url: string }) {
  if (!url.startsWith("https://")) return null;
  return (
    <a
      className="ui-btn ui-soft"
      href={url}
      target="_blank"
      rel="noreferrer noopener"
    >
      <Video />К звонку
      <ArrowUpRight size={14} />
    </a>
  );
}
export function Heading({
  title,
  kicker,
  children,
}: {
  title: ReactNode;
  kicker?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="ui-between ui-heading">
      <div>
        {kicker && <div className="ui-kicker">{kicker}</div>}
        <h1>{title}</h1>
      </div>
      {children && <div className="ui-row">{children}</div>}
    </div>
  );
}
export function Blank({
  title,
  body,
  children,
}: {
  title: string;
  body?: string;
  children?: ReactNode;
}) {
  return (
    <div className="ui-blank">
      <strong>{title}</strong>
      {body && <p>{body}</p>}
      {children}
    </div>
  );
}
