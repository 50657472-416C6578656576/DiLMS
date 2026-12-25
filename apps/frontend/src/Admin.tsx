import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  BookOpen,
  ArrowLeft,
  Files,
  Check,
  Copy,
  Database,
  KeyRound,
  LogOut,
  RefreshCw,
  Server,
  ShieldCheck,
  Users,
} from "lucide-react";
import { api } from "./api";
import { ChangePassword } from "./ChangePassword";
import { Panda } from "./Panda";
import { Tunnels } from "./Tunnels";
import {
  Brand,
  FormActions,
  Message,
  Modal,
  type SignedIn,
  useSubmit,
} from "./studio";
import type { AdminAccount, AdminData, State } from "./types";
import "./admin.css";

type Apply = (state: State) => void;

function localDate(iso: string) {
  return new Date(iso).toLocaleString("ru-RU", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function AdminAccess({
  request,
  apply,
  refresh,
}: {
  request: State["admin_setup"];
  apply: Apply;
  refresh: () => Promise<boolean>;
}) {
  const [checked, setChecked] = useState(false);
  const { submit, busy, error } = useSubmit(async () => {
    if (request) {
      setChecked(false);
      setChecked(await refresh());
    } else {
      setChecked(false);
      apply(await api("admin-request", {}));
    }
  });
  return (
    <>
      <div className="ui-entry-head">
        <h2>Аккаунт администратора</h2>
        <p>
          {request
            ? "Владелец сервера должен подтвердить запрос. Завершите регистрацию в этом же браузере."
            : "Администратор следит за работой сервера и управляет сеансами. Для преподавания нужен отдельный аккаунт."}
        </p>
      </div>
      <form className="ui-form admin-access" onSubmit={submit}>
        {request && (
          <>
            <div className="admin-request">
              <span className="ui-kicker">Код запроса</span>
              <strong>{request.code}</strong>
            </div>
            <div>
              <p>На VPS в каталоге проекта выполните команду</p>
              <code>
                docker compose exec backend python manage.py approve_admin{" "}
                {request.code}
              </code>
            </div>
            <small role="status">
              {checked && "Подтверждение пока не получено. "}
              Статус обновляется каждые 30 секунд.
            </small>
          </>
        )}
        <Message error={error} />
        <button className="ui-btn" type="submit" disabled={busy}>
          {request ? <RefreshCw /> : <ShieldCheck />}
          {busy
            ? "Подождите…"
            : request
              ? "Проверить доступ"
              : "Запросить доступ"}
        </button>
        <a className="ui-link" href="#today">
          Вернуться ко входу
        </a>
      </form>
    </>
  );
}

function TeacherInvite() {
  const input = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState<"idle" | "yes" | "manual">("idle");
  const { submit, busy, error } = useSubmit(async () => {
    const { token } = await api<{ token: string }>("teacher-invite", {});
    setUrl(location.origin + "/#setup/" + encodeURIComponent(token));
  });
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied("yes");
    } catch {
      input.current?.focus();
      input.current?.select();
      setCopied("manual");
    }
  }
  return (
    <section className="ui-card admin-invite">
      <div>
        <h2>Приглашение преподавателя</h2>
        <p className="ui-sub">
          Передайте ссылку лично преподавателю. Если вы пользуетесь одним
          устройством, откройте ссылку в отдельном профиле браузера.
        </p>
      </div>
      {url ? (
        <div className="ui-form">
          <label>
            Ссылка для преподавателя
            <input
              ref={input}
              value={url}
              readOnly
              onFocus={(event) => event.target.select()}
            />
          </label>
          <button type="button" className="ui-btn" onClick={copy}>
            {copied === "yes" ? <Check /> : <Copy />}
            {copied === "yes" ? "Ссылка скопирована" : "Скопировать ссылку"}
          </button>
          {copied === "manual" && (
            <small role="status">Скопируйте выделенную ссылку вручную.</small>
          )}
        </div>
      ) : (
        <form className="ui-form" onSubmit={submit}>
          <Message error={error} />
          <button className="ui-btn" type="submit" disabled={busy}>
            <KeyRound />
            {busy ? "Получаем ссылку…" : "Получить ссылку для преподавателя"}
          </button>
        </form>
      )}
    </section>
  );
}

function Overview({ data }: { data: AdminData }) {
  const redis = {
    ok: "Подключён",
    unavailable: "Недоступен",
    local: "Локальный режим",
  };
  const metrics = [
    {
      label: "База данных",
      value: data.database ? "Подключена" : "Недоступна",
      Icon: Database,
      alert: !data.database,
    },
    {
      label: "Redis",
      value: redis[data.redis],
      Icon: Server,
      alert: data.redis === "unavailable",
    },
    { label: "Ученики", value: data.students, Icon: Users },
    { label: "Занятия", value: data.lessons, Icon: BookOpen },
  ];
  return (
    <section className="admin-metrics" aria-label="Состояние студии">
      {metrics.map(({ label, value, Icon, alert }) => (
        <div className="ui-card" key={label} data-alert={alert}>
          <span className="ui-row ui-sub">
            <Icon />
            {label}
          </span>
          <strong>{value}</strong>
        </div>
      ))}
    </section>
  );
}

function Revoke({
  account,
  close,
  done,
}: {
  account: AdminAccount;
  close: () => void;
  done: Apply;
}) {
  const { submit, busy, error } = useSubmit(async () => {
    done(await api("admin-revoke", { user_id: account.id }));
  });
  const cancel = () => {
    if (!busy) close();
  };
  return (
    <Modal title="Завершить все сеансы?" onClose={cancel}>
      <form className="ui-form" onSubmit={submit}>
        <p>
          Пользователь <strong>{account.username}</strong> выйдет из аккаунта на
          всех устройствах. Несохранённые изменения могут быть потеряны.
        </p>
        <FormActions busy={busy} error={error} onCancel={cancel}>
          Завершить сеансы
        </FormActions>
      </form>
    </Modal>
  );
}

export function AdminPanel({
  state,
  accessLink,
  apply,
  logout,
  notify,
  children,
}: {
  state: SignedIn;
  accessLink: boolean;
  apply: Apply;
  logout: () => void;
  notify: (message: string) => void;
  children?: ReactNode;
}) {
  const [target, setTarget] = useState<AdminAccount | null>(null);
  const data = state.admin;
  useEffect(() => {
    document.title =
      (children ? "Материалы из чата" : "Техническая панель") +
      " · " +
      state.studio;
  }, [state.studio, children]);
  return (
    <>
      <header className="ui-header">
        <div className="ui-container ui-top admin-top">
          <span className="ui-logo">
            <Brand title={state.studio} />
          </span>
          {state.mascot && <Panda role="admin" />}
          <button
            type="button"
            className="ui-link"
            aria-label="Выйти из аккаунта"
            onClick={logout}
          >
            <LogOut />
            <span>
              Выйти<span className="admin-logout-detail"> из аккаунта</span>
            </span>
          </button>
        </div>
      </header>
      <main className="ui-container ui-content admin-panel">
        {children ? (
          <>
            <a href="#today" className="ui-link ui-back">
              <ArrowLeft />
              Техническая панель
            </a>
            {children}
          </>
        ) : (
          <>
            <div className="ui-heading ui-between">
              <div>
                <div className="ui-kicker ui-row">
                  <ShieldCheck />
                  Администратор · {state.me.username}
                </div>
                <h1>Техническая панель</h1>
              </div>
              <div className="ui-row admin-actions">
                <ChangePassword username={state.me.username} notify={notify} />
                <a className="ui-btn ui-soft" href="#drafts">
                  <Files />
                  Материалы из чата
                </a>
              </div>
            </div>
            <div className="ui-stack">
              {accessLink && (
                <section className="ui-card admin-switch">
                  <h2>Эта ссылка для другого аккаунта</h2>
                  <p>
                    Вы вошли как администратор. Откройте ссылку в другом профиле
                    браузера или выйдите и продолжите здесь.
                  </p>
                  <div className="ui-row">
                    <button className="ui-btn" type="button" onClick={logout}>
                      Выйти и продолжить
                    </button>
                    <a className="ui-link" href="#today">
                      Остаться в панели
                    </a>
                  </div>
                </section>
              )}
              {!state.initialized && <TeacherInvite />}
              {data ? (
                <>
                  <Overview data={data} />
                  {state.me.admin && <Tunnels notify={notify} />}
                  <section className="ui-card admin-accounts">
                    <h2>Учётные записи</h2>
                    {data.accounts.length === 0 ? (
                      <p className="ui-sub">
                        Здесь появятся аккаунты преподавателя и учеников после
                        регистрации.
                      </p>
                    ) : (
                      <ul>
                        {data.accounts.map((account) => (
                          <li key={account.id}>
                            <div>
                              <strong>{account.username}</strong>
                              <div className="ui-detail">
                                {account.role === "teacher"
                                  ? "Преподаватель"
                                  : "Ученик"}
                                {" · "}
                                {account.active ? "Активен" : "Отключён"}
                              </div>
                            </div>
                            <div>
                              <div className="ui-detail">Последний вход</div>
                              {account.last_login
                                ? localDate(account.last_login)
                                : "Ещё не входил"}
                            </div>
                            <div>
                              <div className="ui-detail">Сеансы</div>
                              {account.sessions}
                            </div>
                            <button
                              className="ui-btn ui-soft"
                              type="button"
                              disabled={!account.sessions}
                              onClick={() => setTarget(account)}
                            >
                              Завершить сеансы
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </>
              ) : (
                <Message error="Данные технической панели недоступны." />
              )}
            </div>
          </>
        )}
      </main>
      {!children && target && (
        <Revoke
          account={target}
          close={() => setTarget(null)}
          done={(updated) => {
            apply(updated);
            setTarget(null);
            notify("Сеансы завершены");
          }}
        />
      )}
    </>
  );
}
