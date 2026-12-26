import { useEffect, useState } from "react";
import { ChevronRight, RefreshCw } from "lucide-react";
import { api } from "../api";
import {
  Blank,
  Heading,
  Message,
  MonthSwitch,
  StudentName,
  errorText,
  useStudio,
} from "../studio";
import type { Student } from "../types";
import { Operation, type Action } from "./Operation";
import "./style.css";

type Account = {
  student: number;
  price: string;
  currency: string;
  balance: number;
};
type Overview = {
  income: Record<string, string>;
  accounts: Account[];
};
type Entry = {
  id: number;
  created: string;
  kind: "payment" | "adjustment" | "charge" | "restore";
  lesson_id: number | null;
  lessons: number;
  amount: string;
  price: string;
  currency: string;
  note: string;
};
export type Statement = {
  student: number;
  revision: number;
  balance: number;
  price?: string;
  currency?: string;
  entries: Entry[];
};

function useBilling<T>(path: string) {
  // Follow successful lesson edits and the dashboard's focus/interval refreshes.
  const { state } = useStudio();
  const [stamp, bump] = useState(0);
  const [data, receive] = useState<T>();
  const [error, fail] = useState("");
  useEffect(() => {
    let active = true;
    api<T>("billing/" + path).then(
      (result) => {
        if (!active) return;
        receive(result);
        fail("");
      },
      (e) => {
        if (!active) return;
        receive(undefined);
        fail(errorText(e));
      },
    );
    return () => {
      active = false;
    };
  }, [path, state, stamp]);
  return { data, error, reload: () => bump((n) => n + 1), receive };
}

function money(value: string, currency: string) {
  return (
    Number(value).toLocaleString("ru-RU", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }) +
    " " +
    currency
  );
}

function Balance({ value }: { value: number }) {
  return (
    <span className={"billing-balance" + (value <= 1 ? " low" : "")}>
      Остаток · {value}
    </span>
  );
}

export function Billing() {
  const { today } = useStudio();
  const [month, change] = useState(today.slice(0, 7));
  return (
    <>
      <Heading title="Оплаты" kicker="Только мне">
        <MonthSwitch month={month} change={change} />
      </Heading>
      <Report key={month} month={month} />
    </>
  );
}

function Report({ month }: { month: string }) {
  const { state } = useStudio();
  const { data, error, reload } = useBilling<Overview>("month/" + month);
  if (error)
    return (
      <div className="ui-card ui-between">
        <Message error={error} />
        <button type="button" className="ui-link" onClick={reload}>
          Повторить
        </button>
      </div>
    );
  if (!data) return <p role="status">Загружаем оплаты…</p>;
  const accounts = new Map(
    data.accounts.map((account) => [account.student, account]),
  );
  const students = state.students.filter((s) => !s.archived);
  const income = Object.entries(data.income).sort();
  return (
    <div className="ui-stack">
      <section className="ui-card billing-section">
        <h2>Доход за месяц</h2>
        {income.length ? (
          <div className="billing-income">
            {income.map(([currency, value]) => (
              <strong key={currency}>{money(value, currency)}</strong>
            ))}
          </div>
        ) : (
          <p>Поступлений за этот месяц пока нет.</p>
        )}
        <p className="ui-sub">
          Суммы полученных оплат по времени студии · {state.me.timezone}
        </p>
      </section>
      <section className="ui-card">
        <div className="ui-between">
          <h2>Остаток занятий на сегодня</h2>
          <button
            type="button"
            className="ui-icon"
            aria-label="Обновить оплаты"
            onClick={reload}
          >
            <RefreshCw />
          </button>
        </div>
        {students.length ? (
          <>
            <p className="ui-sub">
              Откройте профиль, чтобы внести оплату или посмотреть журнал.
            </p>
            <div className="ui-list">
              {students.map((student) => {
                const account = accounts.get(student.id);
                return (
                  <a
                    className="ui-student-row"
                    href={"#student/" + student.id}
                    key={student.id}
                  >
                    <div className="ui-row-body">
                      <strong>
                        <StudentName student={student} />
                      </strong>
                      <span className="ui-sub">
                        {account
                          ? money(account.price, account.currency) +
                            " за занятие"
                          : "Тариф не настроен"}
                      </span>
                    </div>
                    {account && <Balance value={account.balance} />}
                    <ChevronRight size={17} />
                  </a>
                );
              })}
            </div>
          </>
        ) : (
          <Blank title="Нет активных учеников">
            <a className="ui-link" href="#students">
              К ученикам
            </a>
          </Blank>
        )}
      </section>
    </div>
  );
}

const kinds = {
  payment: "Оплата",
  adjustment: "Корректировка",
  charge: "Занятие проведено",
  restore: "Списание отменено",
};

function Entries({ entries }: { entries: Entry[] }) {
  const { state } = useStudio();
  const [limit, show] = useState(4);
  const removed = new Set(state.deleted_lessons?.map((row) => row.id));
  const date = new Intl.DateTimeFormat("ru-RU", {
    timeZone: state.me.timezone,
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <div>
      <h3>Журнал операций</h3>
      {!entries.length && <p className="ui-sub">Записей пока нет.</p>}
      {entries.slice(0, limit).map((entry) => (
        <article className="billing-entry" key={entry.id}>
          <div className="ui-between">
            <strong>
              {entry.kind === "payment" && entry.lessons > 1
                ? "Пакет"
                : kinds[entry.kind]}
            </strong>
            <span className="billing-quantity">
              {entry.lessons > 0 ? "+" : ""}
              {entry.lessons} зан.
            </span>
          </div>
          {entry.kind === "payment" && (
            <span>{money(entry.amount, entry.currency)}</span>
          )}
          {entry.note && <p>{entry.note}</p>}
          <div className="ui-row ui-detail">
            <time dateTime={entry.created}>
              {date.format(new Date(entry.created))}
            </time>
            <span>Тариф · {money(entry.price, entry.currency)}</span>
            {entry.lesson_id &&
              (removed.has(entry.lesson_id) ? (
                <span>Занятие в корзине</span>
              ) : (
                <a className="ui-link" href={"#lesson/" + entry.lesson_id}>
                  К уроку
                </a>
              ))}
          </div>
        </article>
      ))}
      {entries.length > limit && (
        <button
          className="ui-link"
          type="button"
          onClick={() => show(limit + 10)}
        >
          Показать ещё
        </button>
      )}
    </div>
  );
}

function Journal({ student }: { student: Student }) {
  const { data, error, reload, receive } = useBilling<Statement>(
    String(student.id),
  );
  // Freeze the revision and currency on opening the dialog, even if a different tab edits the rate.
  const [editing, edit] = useState<{ action: Action; statement: Statement }>();
  return (
    <section className="ui-card billing-section" aria-label="Оплаты">
      <div className="ui-between">
        <h2>Оплаты</h2>
        <button
          className="ui-icon"
          type="button"
          aria-label="Обновить журнал оплат"
          onClick={reload}
        >
          <RefreshCw />
        </button>
      </div>
      <Message error={error} />
      {!data && !error && <p role="status">Загружаем журнал…</p>}
      {data && (
        <>
          {data.price && data.currency ? (
            <div className="ui-between">
              <span>{money(data.price, data.currency)} за занятие</span>
              <span>
                Оплачено всего ·{" "}
                {data.entries.reduce(
                  (total, entry) =>
                    total + (entry.kind === "payment" ? entry.lessons : 0),
                  0,
                )}
              </span>
              <Balance value={data.balance} />
            </div>
          ) : (
            <p className="ui-sub">
              После настройки тарифа каждый проведённый урок уменьшит остаток на
              одно занятие.
            </p>
          )}
          {!student.archived && (
            <div className="ui-row">
              {data.price && (
                <>
                  <button
                    className="ui-btn"
                    type="button"
                    onClick={() => edit({ action: "payment", statement: data })}
                  >
                    Внести оплату
                  </button>
                  <button
                    className="ui-btn ui-soft"
                    type="button"
                    onClick={() =>
                      edit({ action: "adjustment", statement: data })
                    }
                  >
                    Скорректировать
                  </button>
                </>
              )}
              <button
                className="ui-link"
                type="button"
                onClick={() => edit({ action: "rate", statement: data })}
              >
                {data.price ? "Изменить тариф" : "Настроить тариф"}
              </button>
            </div>
          )}
          {data.price && <Entries entries={data.entries} />}
        </>
      )}
      {editing && !student.archived && (
        <Operation
          {...editing}
          student={student}
          close={(result) => {
            edit(undefined);
            if (result) receive(result);
            reload();
          }}
        />
      )}
    </section>
  );
}

export function StudentBilling({ student }: { student: Student }) {
  return <Journal key={student.id} student={student} />;
}
