import { Configure, type AdaptiveConfig } from "../adaptive";
import { useRef, useState, type FormEvent } from "react";
import { useConfirmChange } from "../ClassConfirm";
import { useUnsavedChanges } from "../navigation";
import { CircleCheck, RotateCcw } from "lucide-react";
import { editable } from "./Answer";
import { HomeworkFiles } from "./HomeworkFiles";
import { uploadIssue, withAttachments } from "./homeworkUpload";
import {
  ErrorBox,
  BusyButton,
  dueLabel,
  useOperation,
  type Command,
} from "./common";
import type { Block } from "../types";
type Props = {
  block: Block;
  command: Command;
  close: () => void;
};

export function Assign({
  block: b,
  command,
  close,
  primary,
  published,
}: Props & { primary: number | null; published: boolean }) {
  const [adaptive, setAdaptive] = useState<AdaptiveConfig | null>(null);
  const [previousPriority, setPreviousPriority] = useState(primary);
  const [priority, setPriority] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  useUnsavedChanges(dirty || adaptive !== null);
  const changedPriority = priority && primary !== previousPriority;
  const { busy, run, error } = useOperation();
  const [version, setVersion] = useState(b.version);
  const [visible, setVisible] = useState(b.visible);
  const changed =
    version !== b.version || changedPriority || visible !== b.visible;
  const blocked = !b.visible && !published;
  const finished = !editable(b);
  function assign(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (blocked || uploadIssue(files)) return;
    if (changed) {
      setPreviousPriority(primary);
      setVersion(b.version);
      setVisible(b.visible);
      return;
    }
    const data = new FormData(e.currentTarget);
    void run(async () => {
      await command(
        "assign",
        withAttachments(
          {
            id: b.id,
            version,
            previous_visible: visible,
            reveal_on_assign: !visible,
            fresh: finished || data.get("mode") === "fresh",
            due: data.get("due"),
            skill: data.get("skill"),
            priority: data.has("priority"),
            previous_priority: previousPriority,
            adaptive,
          },
          files,
        ),
      );
      close();
    });
  }
  return (
    <form
      onSubmit={assign}
      onChange={() => setDirty(true)}
      inert={busy}
      className="cr-alert cr-stack"
    >
      <h2>Дать на дом</h2>
      {blocked ? (
        <p role="alert">Сначала опубликуйте урок.</p>
      ) : (
        !b.visible && (
          <p>
            Ученик увидит это упражнение сразу как домашнее задание. Остальные
            скрытые блоки останутся скрытыми.
          </p>
        )
      )}
      <div>
        {!finished && (
          <label className="cr-checkrow">
            <input type="radio" name="mode" defaultChecked value="continue" />
            Продолжить с текущим ответом
          </label>
        )}
        <label className="cr-checkrow">
          <input
            type="radio"
            name="mode"
            defaultChecked={finished}
            value="fresh"
          />
          Начать с чистого листа
        </label>
      </div>
      <label>
        Сдать до (необязательно)
        <input type="date" name="due" min="2000-01-01" max="2100-12-31" />
      </label>
      <label>
        Навык или тема
        <input
          name="skill"
          maxLength={80}
          defaultValue={b.skill ?? ""}
          placeholder="Например, Past Simple"
        />
      </label>
      <label className="cr-checkrow">
        <input
          type="checkbox"
          name="priority"
          checked={priority}
          onChange={(e) => {
            setPriority(e.target.checked);
            setPreviousPriority(primary);
          }}
        />
        {primary
          ? "Сделать главным вместо предыдущего"
          : "Главное задание на пять минут"}
      </label>
      <HomeworkFiles files={files} change={setFiles} disabled={busy} />
      <Configure block={b} onChange={setAdaptive} />
      <small>
        Предыдущие попытки сохранятся. Ввод дома виден только ученику до
        отправки.
      </small>
      {changedPriority && (
        <p role="alert">
          Главное задание изменилось в другой вкладке. Сверьте приоритет перед
          назначением.
        </p>
      )}
      {visible !== b.visible && (
        <p role="alert">
          Видимость упражнения изменилась. Сейчас оно{" "}
          {b.visible ? "открыто" : "скрыто"}.
        </p>
      )}
      {version !== b.version ? (
        <div role="alert">
          Ученик успел изменить ответ. Проверьте его перед назначением.
        </div>
      ) : (
        <ErrorBox message={error} />
      )}
      <div className="cr-row">
        <BusyButton
          busy={busy}
          disabled={blocked || !!uploadIssue(files)}
          label={
            changed
              ? "Учесть изменения"
              : visible
                ? "Назначить"
                : "Открыть и назначить"
          }
        />
        <button
          type="button"
          className="cr-button"
          disabled={busy}
          onClick={close}
        >
          Отмена
        </button>
      </div>
    </form>
  );
}

export function Deadline({ block: b, command, close }: Props) {
  const { busy, run, error } = useOperation();
  const [previousDue, setPreviousDue] = useState(b.due);
  const [due, setDue] = useState(b.due);
  const conflict = previousDue !== b.due;
  useUnsavedChanges(due !== previousDue);
  function save(e: FormEvent) {
    e.preventDefault();
    if (conflict || due === previousDue) return;
    void run(async () => {
      await command("deadline", { id: b.id, previous_due: previousDue, due });
      close();
    });
  }
  return (
    <form className="cr-alert cr-stack" onSubmit={save}>
      <label>
        Сдать до (необязательно)
        <input
          type="date"
          name="due"
          value={due}
          min="2000-01-01"
          max="2100-12-31"
          disabled={busy}
          onChange={(e) => setDue(e.target.value)}
        />
      </label>
      {conflict ? (
        <div role="alert" className="cr-between">
          Срок изменился в другой вкладке. Сейчас{" "}
          {b.due ? "до " + dueLabel(b.due) : "без срока"}.
          <button
            type="button"
            className="cr-button"
            onClick={() => setPreviousDue(b.due)}
          >
            Учесть изменения
          </button>
        </div>
      ) : (
        <ErrorBox message={error} />
      )}
      <div className="cr-row">
        <button
          className="cr-button cr-primary"
          disabled={busy || conflict || due === previousDue}
        >
          {busy ? "Сохраняем…" : "Сохранить срок"}
        </button>
        {due && (
          <button
            type="button"
            className="cr-button"
            disabled={busy}
            onClick={() => setDue("")}
          >
            Убрать срок
          </button>
        )}
        <button
          type="button"
          className="cr-button"
          disabled={busy}
          onClick={close}
        >
          Отмена
        </button>
      </div>
    </form>
  );
}

export function feedbackDraft(b: Block) {
  const comment = b.attempts.at(-1)?.comment ?? "";
  return { id: b.id, version: b.version, initialComment: comment, comment };
}
export type FeedbackDraft = ReturnType<typeof feedbackDraft>;

export function Feedback({
  block: b,
  command,
  close,
  draft,
  onEdit,
}: Props & { draft: FeedbackDraft; onEdit: (value: FeedbackDraft) => void }) {
  const { busy, run, error } = useOperation();
  const { id, version, initialComment, comment } = draft;
  const [copyMessage, setCopyMessage] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const conflict = id !== b.id || version !== b.version;
  const dirty = comment !== initialComment;
  useUnsavedChanges(dirty);
  const confirmChange = useConfirmChange();
  async function discard() {
    if (
      !dirty ||
      (await confirmChange("Закрыть черновик комментария без сохранения?"))
    )
      close();
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(comment);
      setCopyMessage("Комментарий скопирован");
    } catch {
      field.current?.focus();
      field.current?.select();
      setCopyMessage("Текст выделен. Скопируйте его через меню устройства.");
    }
  }
  function send(redo: boolean) {
    if (conflict) return;
    void run(async () => {
      await command("feedback", { id, comment, redo, version });
      close();
    });
  }
  return (
    <div className="cr-stack">
      <label>
        Комментарий к ответу
        <textarea
          ref={field}
          value={comment}
          onChange={(e) => {
            onEdit({ ...draft, comment: e.target.value });
          }}
          readOnly={conflict}
          maxLength={5000}
          disabled={busy}
          rows={2}
        />
      </label>
      {conflict ? (
        <div className="cr-alert cr-danger cr-stack">
          <p role="alert">
            {id !== b.id
              ? "Задание изменилось."
              : b.status === "draft"
                ? "Ответ снова в черновике."
                : "Работа изменилась."}{" "}
            Комментарий относится к прежнему ответу. Отправить его с новой
            попыткой нельзя.
          </p>
          <div className="cr-row">
            {comment && (
              <button type="button" className="cr-button" onClick={copy}>
                Скопировать комментарий
              </button>
            )}
            <button
              type="button"
              className="cr-button"
              disabled={busy}
              onClick={discard}
            >
              Закрыть черновик
            </button>
          </div>
          {copyMessage && <small role="status">{copyMessage}</small>}
        </div>
      ) : (
        <div className="cr-row">
          <button
            type="button"
            className="cr-button cr-primary"
            disabled={busy}
            onClick={() => send(false)}
          >
            <CircleCheck size={16} />
            Принять
          </button>
          <button
            type="button"
            className="cr-button"
            disabled={busy}
            onClick={() => send(true)}
          >
            <RotateCcw size={15} />
            Вернуть на доработку
          </button>
          {b.status !== "submitted" && (
            <button
              type="button"
              className="cr-button"
              disabled={busy}
              onClick={discard}
            >
              Отмена
            </button>
          )}
        </div>
      )}
      {!conflict && <ErrorBox message={error} />}
    </div>
  );
}
