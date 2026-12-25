import { Selection, formatted, parts } from "./Exercises";
import { useCallback, useEffect, useRef, useState } from "react";
import { Lightbulb, Send } from "lucide-react";
import { ApiError, requestId } from "../api";
import { useUnsavedChanges } from "../navigation";
import type { Block } from "../types";
import {
  ErrorBox,
  errorText,
  useOperation,
  type Load,
  type Command,
} from "./common";
type DraftStatus =
  "idle" | "pending" | "saving" | "saved" | "conflict" | "failed";
export type DraftProps = {
  block: Block;
  command: Command;
  load: Load;
  recover: (text: string) => void;
};
export const editable = (b: Block) =>
  ["draft", "incorrect", "returned"].includes(b.status);

function useDraft({ block, command, load, recover }: DraftProps) {
  const [value, setValue] = useState(block.value);
  const local = useRef(block.value);
  const saved = useRef(block);
  const conflict = useRef<Block | null>(null);
  const [phase, setPhase] = useState<DraftStatus>(
    block.version ? "saved" : "idle",
  );
  const [error, setError] = useState("");
  const timer = useRef<number | undefined>(undefined);
  const saving = useRef<Promise<boolean> | null>(null);
  const active = useRef(true);
  const firstKeystroke = useRef(0);
  const submission = useRef<string | null>(null);
  const { id } = block;
  useUnsavedChanges(phase !== "idle" && phase !== "saved");

  function sync(remote: Block) {
    if (remote.version <= saved.current.version) return;
    if (
      local.current !== saved.current.value &&
      remote.value !== local.current
    ) {
      clearTimeout(timer.current);
      conflict.current = remote;
      setPhase("conflict");
      return;
    }
    saved.current = remote;
    conflict.current = null;
    setValue(remote.value);
    local.current = remote.value;
    setPhase("saved");
    setError("");
  }
  useEffect(() => {
    if (!saving.current) sync(block);
  }, [block]);

  // One in-flight write per input. Later keystrokes are coalesced, never reordered.
  const flush = useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current);
    firstKeystroke.current = 0;
    if (conflict.current) return false;
    if (saving.current) return saving.current;
    const drain = async () => {
      while (active.current && local.current !== saved.current.value) {
        setPhase("saving");
        const sending = local.current;
        try {
          const next = await command("save", {
            id,
            value: sending,
            version: saved.current.version,
          });
          const accepted = next.blocks.find((b) => b.id === id);
          if (!accepted) throw new ApiError(404, "Задание недоступно");
          saved.current = accepted;
        } catch (e) {
          if (!active.current) return false;
          if (e instanceof ApiError && e.status === 409) {
            const newest = (await load())?.blocks.find((b) => b.id === id);
            if (newest && newest.value === local.current) {
              saved.current = newest;
              break;
            }
            if (newest) {
              conflict.current = newest;
              setPhase("conflict");
              return false;
            }
          }
          setPhase("failed");
          setError(errorText(e));
          return false;
        }
      }
      if (!active.current) return false;
      setPhase("saved");
      setError("");
      return true;
    };
    saving.current = drain();
    try {
      return await saving.current;
    } finally {
      saving.current = null;
    }
  }, [id, command, load]);

  useEffect(() => {
    active.current = true;
    async function retry() {
      // Reconnection may precede the failed response from the old connection.
      if (saving.current) await saving.current;
      if (active.current && local.current !== saved.current.value) void flush();
    }
    function hide() {
      if (document.hidden && local.current !== saved.current.value)
        void flush();
    }
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", hide);
    return () => {
      active.current = false;
      clearTimeout(timer.current);
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", hide);
      if (block.kind === "choice") return;
      function keepUnsavedText() {
        if (local.current.trim() && local.current !== saved.current.value)
          recover(formatted(block.kind, local.current));
      }
      if (saving.current) void saving.current.then(keepUnsavedText);
      else keepUnsavedText();
    };
  }, [flush, recover, block.kind]);

  function change(next: string) {
    local.current = next;
    setValue(next);
    submission.current = null;
    if (conflict.current) return;
    clearTimeout(timer.current);
    setPhase("pending");
    firstKeystroke.current ||= Date.now();
    if (block.kind === "choice") void flush();
    else
      timer.current = window.setTimeout(
        () => void flush(),
        Math.min(300, Math.max(0, firstKeystroke.current + 650 - Date.now())),
      );
  }
  function resolve(keepLocal: boolean) {
    if (!conflict.current) return;
    saved.current = conflict.current;
    conflict.current = null;
    if (keepLocal) void flush();
    else {
      local.current = saved.current.value;
      setValue(local.current);
      setPhase("saved");
      setError("");
    }
  }
  async function submit() {
    if (!(await flush())) return;
    submission.current ||= requestId();
    const result = await command("submit", {
      id,
      version: saved.current.version,
      request_id: submission.current,
    });
    const answer = result.blocks.find((b) => b.id === id);
    if (answer) sync(answer);
    submission.current = null;
  }
  return {
    value,
    change,
    flush,
    submit,
    phase,
    error,
    resolve,
    remote: conflict.current,
  };
}

export function Choices({
  block,
  value,
  select,
}: {
  block: Pick<Block, "choices">;
  value: string;
  select?: (text: string) => void;
}) {
  return (
    <div className="cr-options" role="group" aria-label="Варианты ответа">
      {block.choices.map((choice, i) => (
        <button
          type="button"
          key={choice}
          disabled={!select}
          className="cr-option"
          onClick={() => select?.(choice)}
          aria-pressed={choice === value}
        >
          <span className="cr-letter">{String.fromCharCode(65 + i)}</span>
          {choice}
        </button>
      ))}
    </div>
  );
}
export function Answer({ block: b, command, load, recover }: DraftProps) {
  const draft = useDraft({ block: b, command, load, recover });
  const { busy, error, run } = useOperation();
  const disabled = busy || !editable(b);
  const status = {
    idle: "",
    pending: "Сохраняем…",
    saving: "Сохраняем…",
    saved: "Сохранено",
    failed: "Не сохранено",
    conflict: "Изменено в другой вкладке",
  }[draft.phase];
  const field = {
    value: draft.value,
    placeholder:
      b.kind === "open"
        ? "Напишите ответ…"
        : b.kind === "fix"
          ? "Напишите исправленное предложение…"
          : "Введите пропущенное слово…",
    "aria-label": "Ваш ответ",
    disabled,
    maxLength: 16000,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      draft.change(e.target.value),
    onBlur: () => {
      if (draft.phase === "pending") void draft.flush();
    },
  };
  return (
    <form
      className="cr-stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!disabled) void run(draft.submit);
      }}
    >
      {b.kind === "order" || b.kind === "multi" ? (
        <Selection
          block={b}
          value={draft.value}
          onChange={disabled ? undefined : draft.change}
        />
      ) : b.kind === "choice" ? (
        <Choices
          block={b}
          value={draft.value}
          select={disabled ? undefined : draft.change}
        />
      ) : b.kind === "gap" ? (
        <input {...field} />
      ) : (
        <textarea {...field} rows={4} />
      )}
      {editable(b) && (
        <div className="cr-between cr-muted">
          <span>
            {b.homework
              ? "До отправки ответ виден только вам"
              : "Преподаватель видит ваш ввод"}
          </span>
          <span role="status">{status}</span>
        </div>
      )}
      {draft.phase === "failed" && (
        <div className="cr-alert cr-danger cr-between" role="alert">
          {draft.error}
          <button
            type="button"
            className="cr-button"
            onClick={() => void draft.flush()}
          >
            Повторить сохранение
          </button>
        </div>
      )}
      {draft.remote && (
        <div className="cr-alert cr-danger cr-stack" role="alert">
          <strong>Есть более свежий ответ</strong>
          <span className="cr-copy">
            {formatted(b.kind, draft.remote.value) || "Пустой ответ"}
          </span>
          <div className="cr-row">
            <button
              type="button"
              className="cr-button"
              onClick={() => draft.resolve(false)}
            >
              Загрузить с сервера
            </button>
            {editable(draft.remote) && (
              <button
                type="button"
                className="cr-button"
                onClick={() => draft.resolve(true)}
              >
                Сохранить мой вариант
              </button>
            )}
          </div>
        </div>
      )}
      {b.hint_shown && b.hint && (
        <p className="cr-hint cr-copy">
          <b>Подсказка. </b>
          {b.hint}
        </p>
      )}
      {editable(b) && (
        <div className="cr-row">
          <button
            className="cr-button cr-primary"
            disabled={
              disabled ||
              !draft.value.trim() ||
              !!draft.remote ||
              (b.kind === "order" &&
                parts(draft.value).length !== b.choices.length)
            }
          >
            <Send size={15} />
            {busy
              ? "Отправляем…"
              : b.kind === "open"
                ? "Сдать на проверку"
                : b.attempts.some(
                      (a) => a.homework === b.homework && a.correct === false,
                    )
                  ? "Проверить ещё раз"
                  : "Проверить"}
          </button>
          {b.has_hint && !b.hint_shown && (
            <button
              type="button"
              className="cr-button cr-quiet"
              disabled={disabled}
              onClick={() => void run(() => command("hint", { id: b.id }))}
            >
              <Lightbulb size={17} />
              Подсказка
            </button>
          )}
        </div>
      )}
      <ErrorBox message={error} />
    </form>
  );
}

type CommentHandler = (data: {
  id: number;
  attempt_id: number;
  previous_comment: string;
  comment: string;
}) => Promise<unknown>;
function AttemptComment({
  blockId,
  attempt,
  send,
}: {
  blockId: number;
  attempt: Block["attempts"][number];
  send: CommentHandler;
}) {
  const [editing, setEditing] = useState(false);
  const [previous, setPrevious] = useState(attempt.comment);
  const [text, setText] = useState(attempt.comment);
  const { busy, run, error } = useOperation();
  useUnsavedChanges(editing && previous !== text);
  if (!editing)
    return (
      <button
        className="cr-button cr-quiet"
        type="button"
        onClick={() => {
          setPrevious(attempt.comment);
          setText(attempt.comment);
          setEditing(true);
        }}
      >
        {attempt.comment ? "Изменить комментарий" : "Прокомментировать попытку"}
      </button>
    );
  return (
    <form
      className="cr-stack cr-close-stack"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await send({
            id: blockId,
            attempt_id: attempt.id,
            previous_comment: previous,
            comment: text,
          });
          setEditing(false);
        });
      }}
    >
      <label>
        Комментарий к попытке
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={2}
          maxLength={5000}
          disabled={busy}
        />
      </label>
      {previous !== attempt.comment && (
        <small role="alert">
          Комментарий уже изменён. Сверьте его с текущим текстом.
        </small>
      )}
      <ErrorBox message={error} />
      <div className="cr-row">
        <button
          type="submit"
          className="cr-button cr-primary"
          disabled={busy || previous !== attempt.comment}
        >
          Сохранить комментарий
        </button>
        <button
          className="cr-button"
          type="button"
          disabled={busy}
          onClick={() => setEditing(false)}
        >
          Отмена
        </button>
      </div>
    </form>
  );
}

export function Attempts({
  block: b,
  zone,
  onComment,
}: {
  block: Pick<Block, "kind" | "attempts" | "id">;
  zone: string;
  onComment?: CommentHandler;
}) {
  if (!b.attempts.length) return null;
  return (
    <details>
      <summary>История ответов · {b.attempts.length}</summary>
      <div className="cr-stack">
        {b.attempts.map((a, i) => (
          <div key={a.id} className="cr-history">
            <div className="cr-muted">
              {i ? "Попытка " + (i + 1) : "Первая попытка"} ·{" "}
              {a.homework ? "Дома" : "В классе"} ·{" "}
              {new Date(a.created).toLocaleString("ru-RU", {
                timeZone: zone,
                day: "numeric",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </div>
            {a.audio ? (
              <audio
                controls
                preload="none"
                src={a.audio}
                aria-label={"Аудиозапись попытки " + (i + 1)}
              />
            ) : (
              <p className="cr-copy">{formatted(b.kind, a.value)}</p>
            )}
            <div className="cr-muted">
              {a.correct === null
                ? "Свободный ответ"
                : a.correct
                  ? "Верно"
                  : "С ошибкой"}{" "}
              · {a.assisted ? "С подсказкой" : "Без подсказки"}
              {a.score != null && <> · Оценка {a.score} из 100</>}
              {a.is_test && " · Тест"}
            </div>
            {a.comment && <p className="cr-copy">Комментарий · {a.comment}</p>}
            {onComment && (
              <AttemptComment blockId={b.id} attempt={a} send={onComment} />
            )}
          </div>
        ))}
      </div>
    </details>
  );
}
