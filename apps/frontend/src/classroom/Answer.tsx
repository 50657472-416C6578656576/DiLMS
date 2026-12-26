import { Selection } from "./Exercises";
import { canSubmit, formatted, hasSelection } from "./formats";
import { Downloads, HomeworkFiles } from "./HomeworkFiles";
import { uploadIssue, withAttachments } from "./homeworkUpload";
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
  recoverFiles?: (files: string[]) => void;
};
export const editable = (b: Block) =>
  ["draft", "incorrect", "returned"].includes(b.status);

function useDraft({ block, command, load, recover, recoverFiles }: DraftProps) {
  const [value, setValue] = useState(block.value);
  const [files, setFiles] = useState<File[]>([]);
  const local = useRef(block.value);
  const saved = useRef(block);
  const conflict = useRef<Block | null>(null);
  const [shownConflict, showConflict] = useState<Block | null>(null);
  const [sendError, setSendError] = useState("");
  const setConflict = useCallback((next: Block | null) => {
    conflict.current = next;
    showConflict(next);
  }, []);
  const [phase, setPhase] = useState<DraftStatus>(
    block.version ? "saved" : "idle",
  );
  const [error, setError] = useState("");
  const timer = useRef<number | undefined>(undefined);
  const saving = useRef<Promise<boolean> | null>(null);
  const active = useRef(true);
  const firstKeystroke = useRef(0);
  const submission = useRef<{ id: string; version: number } | null>(null);
  const picked = useRef(files);
  const { id } = block;
  useUnsavedChanges(
    files.length > 0 || (phase !== "idle" && phase !== "saved"),
  );

  const acknowledge = useCallback((remote: Block) => {
    // The response can arrive via a room refresh after a lost POST. Keep the
    // receipt while the pupil starts typing, but never clear a new file choice.
    const pending = submission.current;
    if (!pending || !remote.attempts.some((a) => a.receipt === pending.id))
      return false;
    submission.current = null;
    setSendError("");
    picked.current = [];
    setFiles(picked.current);
    return (
      remote.version === pending.version + 1 &&
      editable(remote) &&
      remote.value === saved.current.value
    );
  }, []);
  function sync(remote: Block) {
    if (acknowledge(remote) && local.current !== remote.value) {
      // Only our own attempt changed. The new text is still queued for autosave.
      saved.current = remote;
      return;
    }
    if (remote.version <= saved.current.version) return;
    if (
      (picked.current.length > 0 || local.current !== saved.current.value) &&
      remote.value !== local.current
    ) {
      clearTimeout(timer.current);
      setConflict(remote);
      setPhase("conflict");
      return;
    }
    saved.current = remote;
    setConflict(null);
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
            if (newest && acknowledge(newest)) {
              saved.current = newest;
              continue;
            }
            if (newest && newest.value === local.current) {
              saved.current = newest;
              break;
            }
            if (newest) {
              setConflict(newest);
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
  }, [id, command, load, setConflict, acknowledge]);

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
      if (picked.current.length)
        recoverFiles?.(picked.current.map((f) => f.name));
      if (block.kind === "choice") return;
      function keepUnsavedText() {
        if (local.current.trim() && local.current !== saved.current.value)
          recover(formatted(block.kind, local.current));
      }
      if (saving.current) void saving.current.then(keepUnsavedText);
      else keepUnsavedText();
    };
  }, [flush, recover, recoverFiles, block.kind]);

  function change(next: string) {
    local.current = next;
    setValue(next);
    setSendError("");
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
    if (!shownConflict || shownConflict !== conflict.current) return;
    setSendError("");
    submission.current = null;
    saved.current = shownConflict;
    setConflict(null);
    if (keepLocal) void flush();
    else {
      local.current = saved.current.value;
      setValue(local.current);
      setPhase("saved");
      setError("");
    }
  }
  function changeFiles(next: File[]) {
    setSendError("");
    submission.current = null;
    picked.current = next;
    setFiles(next);
  }
  async function submit() {
    if (!(await flush()) || picked.current !== files || conflict.current)
      return;
    if (submission.current?.version !== saved.current.version)
      submission.current = { id: requestId(), version: saved.current.version };
    const pending = submission.current;
    setSendError("");
    try {
      const result = await command(
        "submit",
        withAttachments(
          {
            id,
            version: pending.version,
            request_id: pending.id,
          },
          files,
        ),
      );
      const answer = result.blocks.find((b) => b.id === id);
      if (answer) sync(answer);
      changeFiles([]);
    } catch (e) {
      if (pending === submission.current) {
        setSendError(errorText(e));
        void load();
      }
    }
  }
  return {
    value,
    files,
    changeFiles,
    change,
    flush,
    submit,
    phase,
    error,
    resolve,
    remote: shownConflict,
    sendError,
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
export function Answer({
  block: b,
  command,
  load,
  recover,
  recoverFiles,
}: DraftProps) {
  const draft = useDraft({ block: b, command, load, recover, recoverFiles });
  const { busy, error, run } = useOperation();
  const disabled = busy || !editable(b);
  // Adaptive follow-up steps reuse this editor but do not submit files.
  const allowsFiles = !!recoverFiles && b.homework && b.kind !== "voice";
  const ready =
    !disabled &&
    !draft.remote &&
    !uploadIssue(draft.files) &&
    (canSubmit(b, draft.value) ||
      (allowsFiles && b.kind === "open" && draft.files.length > 0));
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
        ? allowsFiles
          ? "Напишите ответ или прикрепите файлы…"
          : "Напишите ответ…"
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
        if (ready) void run(draft.submit);
      }}
    >
      {hasSelection(b.kind) ? (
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
      ) : !editable(b) &&
        !draft.value &&
        b.attempts.at(-1)?.attachments?.length ? null : (
        <textarea {...field} rows={4} />
      )}
      {allowsFiles && editable(b) && (
        <HomeworkFiles
          files={draft.files}
          change={draft.changeFiles}
          disabled={busy}
          answer
        />
      )}
      {!editable(b) && draft.files.length > 0 && !busy && (
        <div className="cr-alert cr-stack" role="alert">
          Ответ уже отправлен. Сверьте файлы последней попытки с выбранными на
          этом устройстве.
          <p className="cr-copy">
            {draft.files.map((file) => file.name).join(" · ")}
          </p>
          <button
            type="button"
            className="cr-button"
            onClick={() => draft.changeFiles([])}
          >
            Снять выбор на этом устройстве
          </button>
        </div>
      )}
      {editable(b) && (
        <div className="cr-between cr-muted">
          <span>
            {b.homework
              ? "До отправки ответ виден только вам"
              : "Преподаватель видит ваш ввод"}
          </span>
          <span role="status">
            {draft.files.length && draft.phase === "saved"
              ? draft.value
                ? "Ответ сохранён без файлов"
                : "Файлы ещё не отправлены"
              : status}
          </span>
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
          {draft.files.length > 0 && editable(draft.remote) && (
            <p>
              Выберите текст для сдачи. Выбранные здесь файлы останутся в форме.
            </p>
          )}
          <span className="cr-copy">
            {formatted(b.kind, draft.remote.value, b.choices) || "Пустой ответ"}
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
          <button className="cr-button cr-primary" disabled={!ready}>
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
      <ErrorBox message={draft.sendError || error} />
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
  recover,
}: {
  recover?: (text: string) => void;
  blockId: number;
  attempt: Block["attempts"][number];
  send: CommentHandler;
}) {
  const [editing, setEditing] = useState(false);
  const [previous, setPrevious] = useState(attempt.comment);
  const [text, setText] = useState(attempt.comment);
  const { busy, run, error } = useOperation();
  useUnsavedChanges(editing && previous !== text);
  const unsaved = useRef("");
  useEffect(() => {
    unsaved.current = editing && previous !== text ? text : "";
  }, [editing, previous, text]);
  useEffect(
    () => () => {
      if (unsaved.current.trim()) recover?.(unsaved.current);
    },
    [recover],
  );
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
          unsaved.current = "";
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
  recover,
}: {
  recover?: (text: string) => void;
  block: Pick<Block, "kind" | "attempts" | "id"> &
    Partial<Pick<Block, "choices">>;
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
            ) : a.value ? (
              <p className="cr-copy">{formatted(b.kind, a.value, b.choices)}</p>
            ) : null}
            <Downloads files={a.attachments} title="Файлы попытки" />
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
              <AttemptComment
                blockId={b.id}
                attempt={a}
                send={onComment}
                recover={recover}
              />
            )}
          </div>
        ))}
      </div>
    </details>
  );
}
