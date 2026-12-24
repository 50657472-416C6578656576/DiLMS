import { useState, type FormEvent } from "react";
import { CircleCheck, RotateCcw } from "lucide-react";
import { editable } from "./Answer";
import { ErrorBox, BusyButton, useOperation, type Command } from "./common";
import type { Block } from "../types";
export function Assign({
  block: b,
  command,
  close,
}: {
  block: Block;
  command: Command;
  close: () => void;
}) {
  const { busy, run, error } = useOperation();
  const [version, setVersion] = useState(b.version);
  const finished = !editable(b);
  function assign(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (version !== b.version) {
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
        <input type="date" name="due" />
      </label>
      <small>
        Предыдущие попытки сохранятся. Ввод дома виден только ученику до
        отправки.
      </small>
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
          label={version !== b.version ? "Учесть изменения" : "Назначить"}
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

export function Feedback({
  block: b,
  command,
  close,
}: {
  block: Block;
  command: Command;
  close: () => void;
}) {
  const { busy, run, error } = useOperation();
  const [version, setVersion] = useState(b.version);
  const [comment, setComment] = useState(b.attempts.at(-1)?.comment ?? "");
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
