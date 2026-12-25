import { Configure, type AdaptiveConfig } from "../adaptive";
import { useState, type FormEvent } from "react";
import { useUnsavedChanges } from "../navigation";
import { CircleCheck, RotateCcw } from "lucide-react";
import { editable } from "./Answer";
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
}: Props & { primary: number | null }) {
  const [adaptive, setAdaptive] = useState<AdaptiveConfig | null>(null);
  const [previousPriority, setPreviousPriority] = useState(primary);
  const [priority, setPriority] = useState(false);
  const changedPriority = priority && primary !== previousPriority;
  const { busy, run, error } = useOperation();
  const [version, setVersion] = useState(b.version);
  const finished = !editable(b);
  function assign(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (version !== b.version || changedPriority) {
      setPreviousPriority(primary);
      setVersion(b.version);
      return;
    }
    const data = new FormData(e.currentTarget);
    void run(async () => {
      await command("assign", {
        id: b.id,
        version,
        fresh: finished || data.get("mode") === "fresh",
        due: data.get("due"),
        skill: data.get("skill"),
        priority: data.has("priority"),
        previous_priority: previousPriority,
        adaptive,
      });
      close();
    });
  }
  return (
    <form onSubmit={assign} className="cr-alert cr-stack">
      <h2>Дать на дом</h2>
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
          label={
            version !== b.version || changedPriority
              ? "Учесть изменения"
              : "Назначить"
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

export function Feedback({ block: b, command, close }: Props) {
  const { busy, run, error } = useOperation();
  const [version, setVersion] = useState(b.version);
  const [initialComment] = useState(b.attempts.at(-1)?.comment ?? "");
  const [comment, setComment] = useState(initialComment);
  useUnsavedChanges(comment !== initialComment && !busy);
  function send(redo: boolean) {
    void run(async () => {
      await command("feedback", { id: b.id, comment, redo, version });
      close();
    });
  }
  return (
    <div className="cr-stack">
      <label>
        Комментарий к ответу
        <textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          maxLength={5000}
          disabled={busy}
          rows={2}
        />
      </label>
      {version !== b.version ? (
        <div className="cr-alert cr-danger cr-between" role="alert">
          Работа изменилась. Сверьте ответ.
          <button
            type="button"
            className="cr-button"
            onClick={() => setVersion(b.version)}
          >
            Учесть изменения
          </button>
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
        </div>
      )}
      <ErrorBox message={error} />
    </div>
  );
}
