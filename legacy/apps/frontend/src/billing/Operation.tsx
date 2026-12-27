import { useState } from "react";
import { createPortal } from "react-dom";
import { api, requestId } from "../api";
import { FormActions, Modal, useStudio, useSubmit } from "../studio";
import type { Student } from "../types";
import type { Statement } from "./index";

const actions = {
  rate: ["Тариф за занятие", "Сохранить тариф", "Тариф сохранён"],
  payment: ["Внести оплату", "Записать оплату", "Оплата записана"],
  adjustment: [
    "Скорректировать остаток",
    "Сохранить корректировку",
    "Остаток изменён",
  ],
};
export type Action = keyof typeof actions;

function Payment({ statement }: { statement: Statement }) {
  const [count, setCount] = useState("1");
  const [amount, setAmount] = useState<string>();
  const cents = Math.round(Number(statement.price) * 100);
  const total = Number(count) * cents;
  const suggested =
    total > 0 && Number(count) <= 999 ? (total / 100).toFixed(2) : "";
  return (
    <>
      <label>
        Количество занятий
        <input
          type="number"
          name="lessons"
          min={1}
          max={999}
          required
          value={count}
          onChange={(e) => setCount(e.target.value)}
        />
      </label>
      <label>
        Полученная сумма, {statement.currency}
        <input
          name="amount"
          required
          inputMode="decimal"
          maxLength={14}
          value={amount ?? suggested}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      <p className="ui-sub">
        Для пакета укажите общую сумму с учётом скидки. Деньги через студию не
        переводятся.
      </p>
    </>
  );
}

export function Operation({
  action,
  statement,
  student,
  close,
}: {
  action: Action;
  statement: Statement;
  student: Student;
  close: (result?: Statement) => void;
}) {
  const { notify, refresh } = useStudio();
  const [request] = useState(requestId);
  const [title, button, message] = actions[action];
  const { submit, error, busy } = useSubmit(async (form) => {
    const result = await api<Statement>(
      "billing/" + student.id + "/" + action,
      {
        ...Object.fromEntries(form),
        revision: statement.revision,
        ...(action !== "rate" && { request_id: request }),
      },
    );
    close(result);
    notify(message);
    void refresh();
  });
  return createPortal(
    <Modal title={title} onClose={() => !busy && close()}>
      <form className="ui-form" onSubmit={submit}>
        <p className="ui-sub">{student.name} · Только мне</p>
        <fieldset className="ui-form" disabled={busy}>
          {action === "rate" ? (
            <>
              <label>
                Цена занятия
                <input
                  name="price"
                  inputMode="decimal"
                  maxLength={11}
                  required
                  defaultValue={statement.price}
                />
              </label>
              <label>
                Валюта
                <input
                  name="currency"
                  defaultValue={statement.currency ?? "RUB"}
                  minLength={3}
                  maxLength={3}
                  required
                  autoCapitalize="characters"
                />
              </label>
              <p className="ui-sub">
                Введите код из трёх букв, например RUB или USD. Тариф
                применяется к новым операциям. Прошлые записи сохранятся.
              </p>
            </>
          ) : (
            <>
              {action === "payment" ? (
                <Payment statement={statement} />
              ) : (
                <>
                  <label>
                    Изменение баланса
                    <input
                      type="number"
                      name="lessons"
                      min={-999}
                      max={999}
                      required
                      placeholder="Например, −1 или 2"
                    />
                  </label>
                  <p className="ui-sub">
                    Сейчас на балансе · {statement.balance} зан. Отрицательное
                    число уменьшит остаток. Доход за месяц не изменится.
                  </p>
                </>
              )}
              <label>
                Комментарий
                <input
                  name="note"
                  maxLength={240}
                  placeholder="Необязательно"
                />
              </label>
            </>
          )}
        </fieldset>
        <FormActions error={error} busy={busy} onCancel={() => close()}>
          {button}
        </FormActions>
      </form>
    </Modal>,
    document.body,
  );
}
