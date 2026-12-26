import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bell, ChevronRight, X } from "lucide-react";
import {
  Modal,
  Message,
  dayKey,
  localTime,
  monthLabel,
  shortDate,
  useStudio,
  errorText,
} from "./studio";
import type { Notice } from "./types";
import "./notices.css";

const descriptions: Record<string, string> = {
  report: "Готов отчёт за месяц",
  lesson: "Занятие в ближайшие сутки",
  soon: "Пора на занятие",
  submitted: "Ученик отправил ответ",
  assigned: "Задание на дом",
  checked: "Преподаватель проверил работу",
  due: "Пора сдать работу",
  redo: "Работу вернули на доработку",
  reinforce: "Остались примеры на закрепление",
  balance: "Пора пополнить баланс",
};

const compactLayout = "(max-width: 720px)";

export function Notices() {
  const { state, save, today, notify } = useStudio();
  const [shown, show] = useState(false);
  const [compact, setCompact] = useState(
    () => matchMedia(compactLayout).matches,
  );
  const anchor = useRef<HTMLDivElement>(null);
  const bell = useRef<HTMLButtonElement>(null);

  function closePanel() {
    show(false);
    bell.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    const query = matchMedia(compactLayout);
    const resize = () => setCompact(query.matches);
    query.addEventListener("change", resize);
    return () => query.removeEventListener("change", resize);
  }, []);

  useEffect(() => {
    if (!shown || compact) return;
    function dismissOutside(event: Event) {
      if (!anchor.current?.contains(event.target as Node)) show(false);
    }
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") closePanel();
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("focusin", dismissOutside);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("focusin", dismissOutside);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [shown, compact]);

  const [busy, wait] = useState(false);
  const [error, setError] = useState("");
  const items = state.notices ?? [];
  const unread = items.filter((item) => !item.read);
  const { teacher, timezone } = state.me;
  const students = new Map(state.students.map((s) => [s.id, s.name]));
  const lessons = new Map(state.lessons.map((l) => [l.id, l]));
  async function mark(rows: Notice[], leaving = false) {
    if (!rows.length || busy) return;
    wait(true);
    setError("");
    try {
      await save("read-notices", { keys: rows.map((r) => r.key) });
    } catch (e) {
      if (leaving) notify("Не удалось отметить уведомление прочитанным");
      else setError(errorText(e));
    } finally {
      wait(false);
    }
  }
  const content = shown && (
    <div className="notice-content">
      <Message error={error} />
      <div className="ui-between notice-summary">
        <p className="ui-sub">
          {items.length
            ? "Непрочитанные · " + unread.length
            : "Пока нет уведомлений"}
        </p>
        {unread.length > 0 && (
          <button
            className="ui-link"
            disabled={busy}
            onClick={() => void mark(unread)}
          >
            Прочитать все
          </button>
        )}
      </div>
      {items.length > 0 && (
        <div className="notice-list">
          {items.map((item) => {
            const lesson = item.lesson ? lessons.get(item.lesson) : null;
            const href = item.month
              ? "#progress/" + item.student + "/" + item.month
              : item.task
                ? "#homework/" + item.task
                : lesson
                  ? "#lesson/" + lesson.id
                  : "#student/" + item.student;
            const date = lesson
              ? shortDate(dayKey(lesson.start, timezone), today) +
                " · " +
                localTime(lesson.start, timezone)
              : "";
            const detail = [
              item.month ? monthLabel(item.month) : "",
              teacher ? students.get(item.student) : "",
              lesson?.title,
              item.balance !== undefined
                ? "Остаток · " + item.balance
                : item.task
                  ? ""
                  : date,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <a
                className="notice-row"
                key={item.key}
                href={href}
                data-unread={!item.read || undefined}
                onClick={() => {
                  show(false);
                  if (!item.read) void mark([item], true);
                }}
              >
                <span>
                  <strong>{descriptions[item.kind]}</strong>
                  <small>{detail}</small>
                </span>
                <ChevronRight size={17} />
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
  return (
    <div className="notice-anchor" ref={anchor}>
      <button
        ref={bell}
        className="ui-icon notice-bell"
        type="button"
        aria-label="Уведомления"
        title="Уведомления"
        aria-haspopup="dialog"
        aria-expanded={shown}
        onClick={() => show(!shown)}
      >
        <Bell size={19} />
        {unread.length > 0 && (
          <span
            className="notice-dot"
            aria-label={"Непрочитанных · " + unread.length}
          />
        )}
      </button>
      {shown &&
        (compact ? (
          createPortal(
            <Modal title="Уведомления" onClose={() => show(false)}>
              {content}
            </Modal>,
            document.body,
          )
        ) : (
          <section
            className="notice-panel"
            role="dialog"
            aria-label="Уведомления"
          >
            <div className="ui-between notice-head">
              <h2>Уведомления</h2>
              <button
                type="button"
                className="ui-icon"
                autoFocus
                aria-label="Закрыть"
                onClick={closePanel}
              >
                <X aria-hidden />
              </button>
            </div>
            {content}
          </section>
        ))}
    </div>
  );
}
