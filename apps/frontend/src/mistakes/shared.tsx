import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api, requestId } from "../api";
import { lessonRef } from "../library/shared";
import { errorText, Message, Modal, useStudio, useSubmit } from "../studio";
import type { Lesson } from "../types";

export const categories = {
  grammar: "Грамматика",
  vocabulary: "Лексика",
  pronunciation: "Произношение",
  style: "Стиль",
  phrase: "Построение фразы",
  translation: "Перевод",
  other: "Прочее",
};

export type Entry = {
  id: number;
  revision: number;
  created: string;
  source: number | null;
  lesson: number | null;
  skill: string;
  category: keyof typeof categories;
  prompt: string;
  answer: string;
  correction: string;
  note: string;
  due: string;
  resolved: boolean;
};

export function useRead<T>(path: string, version = "") {
  const [stamp, bump] = useState(0);
  const [result, receive] = useState<{
    path: string;
    data?: T;
    error?: string;
  }>();
  useEffect(() => {
    if (!path) return;
    let current = true;
    api<T>(path).then(
      (data) => current && receive({ path, data }),
      (reason) => current && receive({ path, error: errorText(reason) }),
    );
    return () => {
      current = false;
    };
  }, [path, stamp, version]);
  const { data, error = "" } = result?.path === path ? result : {};
  return { data, error, reload: () => bump((n) => n + 1) };
}

type EditProps = {
  studentId: number;
  lesson?: Lesson;
  entry?: Entry;
  close: () => void;
};

export function Edit({ studentId, lesson, entry, close }: EditProps) {
  const [request] = useState(requestId);
  const { notify } = useStudio();
  const { submit, error, busy } = useSubmit(async (form) => {
    const { status, ...fields } = Object.fromEntries(form);
    await api("mistakes/" + studentId + (entry ? "/edit" : "/add"), {
      ...fields,
      resolved: status === "resolved",
      ...(entry
        ? { id: entry.id, revision: entry.revision }
        : { request_id: request, ...(lesson && lessonRef(lesson)) }),
    });
    notify(entry ? "Запись обновлена" : "Ошибка добавлена в журнал");
    close();
  });
  return createPortal(
    <Modal
      title={entry ? "Запись об ошибке" : "Добавить ошибку"}
      onClose={() => !busy && close()}
    >
      <form className="ui-form" onSubmit={submit}>
        <p className="ui-sub">
          Запись видна только вам{lesson ? " · " + lesson.title : ""}.
        </p>
        {entry ? (
          <p>
            <strong>Ответ ученика</strong> · {entry.answer}
          </p>
        ) : (
          <label>
            Ответ ученика
            <textarea
              name="answer"
              required
              maxLength={3000}
              rows={2}
              placeholder="He go to school"
            />
          </label>
        )}
        <label>
          Исправление
          <input
            name="correction"
            defaultValue={entry?.correction}
            maxLength={3000}
            placeholder="He goes to school"
          />
        </label>
        <label>
          Навык
          <input
            name="skill"
            defaultValue={entry?.skill}
            maxLength={80}
            placeholder="Present Simple"
          />
        </label>
        <label>
          Категория
          <select name="category" defaultValue={entry?.category ?? "other"}>
            {Object.entries(categories).map(([key, title]) => (
              <option key={key} value={key}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <label>
          Личная заметка
          <textarea
            name="note"
            defaultValue={entry?.note}
            rows={2}
            maxLength={3000}
          />
        </label>
        <label>
          Дата перепроверки
          <input
            type="date"
            name="due"
            defaultValue={entry?.due}
            min="2000-01-01"
            max="2100-12-31"
          />
          <small>Без даты предложим разминку к следующему уроку.</small>
        </label>
        <label>
          Статус
          <select
            name="status"
            defaultValue={entry?.resolved ? "resolved" : "open"}
          >
            <option value="open">Нужно повторить</option>
            <option value="resolved">Проверено</option>
          </select>
        </label>
        <Message error={error} />
        <div className="ui-form-foot">
          <button
            type="button"
            className="ui-btn ui-soft"
            disabled={busy}
            onClick={close}
          >
            Отмена
          </button>
          <button type="submit" className="ui-btn" disabled={busy}>
            Сохранить запись
          </button>
        </div>
      </form>
    </Modal>,
    document.body,
  );
}
