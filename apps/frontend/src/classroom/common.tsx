import { useRef, useState } from "react";
import { Check } from "lucide-react";
import type { Kind, Room, WorkStatus } from "../types";
import { ApiError } from "../api";
export type Command = (
  action: string,
  payload: object | FormData,
) => Promise<Room>;
export type Load = () => Promise<Room | undefined>;
export const kinds: Record<Kind, string> = {
  text: "Текст",
  link: "Ссылка",
  file: "Изображение или PDF",
  table: "Таблица",
  choice: "Выбор ответа",
  match: "Найти соответствия",
  listening: "Аудирование с вопросами",
  gap: "Пропуск",
  open: "Свободный ответ",
  multi: "Несколько ответов",
  order: "Собрать по порядку",
  fix: "Исправить ошибку",
  voice: "Голосовой ответ",
};
export const statusText: Record<WorkStatus, string> = {
  draft: "Черновик",
  submitted: "На проверке",
  accepted: "Принято",
  correct: "Верно",
  incorrect: "Попробуйте ещё раз",
  returned: "На доработке",
};
export const isExercise = (kind: Kind) =>
  [
    "choice",
    "gap",
    "open",
    "multi",
    "order",
    "fix",
    "voice",
    "match",
    "listening",
  ].includes(kind);
export const errorText = (e: unknown) =>
  e instanceof ApiError
    ? e.message
    : "Нет связи. Проверьте подключение и повторите.";
export const dueLabel = (date: string) =>
  new Date(date + "T12:00:00Z").toLocaleDateString("ru-RU", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
export const linked = (url: string) => /^https:\/\//i.test(url);

export function useOperation() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(work: () => Promise<unknown>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(errorText(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run };
}
export function ErrorBox({ message }: { message: string }) {
  return message ? (
    <div className="cr-alert cr-danger" role="alert">
      {message}
    </div>
  ) : null;
}
export function BusyButton({
  label,
  busy,
  disabled,
}: {
  label: string;
  busy: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="submit"
      className="cr-button cr-primary"
      disabled={busy || disabled}
    >
      <Check size={16} />
      {busy ? "Сохраняем…" : label}
    </button>
  );
}
