import { useState } from "react";
import { createPortal } from "react-dom";
import { Bell, ChevronRight } from "lucide-react";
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

export function Notices() {
  const { state, save, today, notify } = useStudio();
  const [shown, show] = useState(false);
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
  return (
    <>
      <button
        className="ui-icon notice-bell"
        type="button"
        aria-label="Уведомления"
        title="Уведомления"
        aria-haspopup="dialog"
        onClick={() => show(true)}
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
        createPortal(
          <Modal title="Уведомления" onClose={() => show(false)}>
            <Message error={error} />
            <div className="ui-between">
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
          </Modal>,
          document.body,
        )}
    </>
  );
}
