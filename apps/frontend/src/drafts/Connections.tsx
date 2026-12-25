import { useEffect, useRef, useState } from "react";
import { ExternalLink, KeyRound, Plug, Terminal } from "lucide-react";
import { api } from "../api";
import { FormActions, Message, Modal, useSubmit } from "../studio";
import {
  Confirmation,
  CopyButton,
  Refresh,
  stamp,
  useResource,
} from "./shared";

type Connection = {
  kind: "oauth" | "local";
  id: number;
  name: string;
  editable: boolean;
  created_at: string;
  expires_at: string;
  read_lessons: boolean;
  read_answers: boolean;
  read_notes: boolean;
  read_profile_notes: boolean;
};
type ConnectionsState = {
  connections: Connection[];
  can_read_lessons: boolean;
};

export function Connections({ teacher }: { teacher: boolean }) {
  return (
    <section className="ui-card draft-mcp" aria-label="Подключения">
      <ConnectionSection kind="oauth" teacher={teacher} />
      <ConnectionSection kind="local" teacher={teacher} />
    </section>
  );
}

type SectionProps = { teacher: boolean; kind: Connection["kind"] };

function ConnectionSection({ kind, teacher }: SectionProps) {
  const [open, setOpen] = useState(false);
  const local = kind === "local";
  const Icon = local ? Terminal : Plug;
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <Icon aria-hidden="true" />
        {local ? "Локальный клиент MCP" : "Подключить ChatGPT"}
      </summary>
      {open && <ConnectionBody kind={kind} teacher={teacher} />}
    </details>
  );
}

function permissions(values: FormData, allowed: boolean) {
  const read_lessons = allowed && values.has("read_lessons");
  return {
    read_lessons,
    read_answers: read_lessons && values.has("read_answers"),
    read_notes: read_lessons && values.has("read_notes"),
    read_profile_notes: read_lessons && values.has("read_profile_notes"),
  };
}

function PermissionFields({ initial }: { initial?: Connection }) {
  const [lessons, setLessons] = useState(initial?.read_lessons ?? false);
  const [answers, setAnswers] = useState(initial?.read_answers ?? false);
  const [notes, setNotes] = useState(initial?.read_notes ?? false);
  const [profileNotes, setProfileNotes] = useState(
    initial?.read_profile_notes ?? false,
  );
  return (
    <>
      <label className="ui-check">
        <input
          type="checkbox"
          name="read_lessons"
          aria-label="Читать материалы и статусы уроков"
          checked={lessons}
          onChange={(e) => {
            setLessons(e.target.checked);
            if (!e.target.checked) {
              setAnswers(false);
              setNotes(false);
              setProfileNotes(false);
            }
          }}
        />
        Читать материалы и статусы уроков
      </label>
      <small className="ui-help">
        Проверьте тексты уроков, ответов и заметок перед выдачей доступа. В них
        могут быть персональные данные.
      </small>
      {(lessons || initial) && (
        <div className="draft-sensitive">
          <label className="ui-check">
            <input
              type="checkbox"
              name="read_answers"
              disabled={!lessons}
              checked={lessons && answers}
              onChange={(e) => setAnswers(e.target.checked)}
            />
            Читать отправленные ответы учеников
          </label>
          <small>
            Только отправленные ответы. Черновики ученика останутся закрыты.
          </small>
          <label className="ui-check">
            <input
              type="checkbox"
              name="read_notes"
              disabled={!lessons}
              checked={lessons && notes}
              onChange={(e) => setNotes(e.target.checked)}
            />
            Читать личные заметки к урокам
          </label>
          <small>
            Клиент увидит личные записи преподавателя к отдельным занятиям.
          </small>
          <label className="ui-check">
            <input
              type="checkbox"
              name="read_profile_notes"
              disabled={!lessons}
              checked={lessons && profileNotes}
              onChange={(e) => setProfileNotes(e.target.checked)}
            />
            Читать личные заметки из профилей учеников
          </label>
          <small>
            Клиент увидит поле «Личные заметки» в профилях учеников.
          </small>
        </div>
      )}
    </>
  );
}

function EditAccess({
  connection,
  close,
  reload,
}: {
  connection: Connection;
  close: () => void;
  reload: () => Promise<void>;
}) {
  const { submit, error, busy } = useSubmit(async (values) => {
    await api<{ ok: true }>("connections/update", {
      id: connection.id,
      previous: {
        read_lessons: connection.read_lessons,
        read_answers: connection.read_answers,
        read_notes: connection.read_notes,
        read_profile_notes: connection.read_profile_notes,
      },
      ...permissions(values, true),
    });
    await reload();
    close();
  });
  const cancel = () => {
    if (!busy) close();
  };
  return (
    <Modal title="Изменить доступ" onClose={cancel}>
      <form className="ui-form" onSubmit={submit}>
        <p>
          Права подключения «{connection.name}» изменятся сразу. Ключ останется
          прежним.
        </p>
        <PermissionFields initial={connection} />
        <FormActions busy={busy} error={error} onCancel={cancel}>
          Сохранить доступ
        </FormActions>
      </form>
    </Modal>
  );
}

function ServerAddress() {
  const url = location.origin + "/mcp";
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <label>
        Адрес MCP
        <input
          ref={input}
          readOnly
          value={url}
          onFocus={(e) => e.target.select()}
        />
      </label>
      <CopyButton
        text={url}
        label="Скопировать адрес"
        soft
        selectOnFailure={() => input.current?.select()}
      />
    </>
  );
}

function ChatGPTSetup() {
  const showAddress =
    location.protocol === "https:" &&
    !/(^|\.)localhost\.?$|^127\.|^\[::1\]$/.test(location.hostname);
  return (
    <div className="draft-pair">
      <div className="ui-form">
        <h3>Перед подключением</h3>
        {showAddress ? (
          <>
            <p className="ui-sub">
              Скопируйте адрес для ChatGPT. Сервер должен быть доступен из
              интернета по HTTPS.
            </p>
            <ServerAddress />
          </>
        ) : (
          <p className="draft-advice">
            Для подключения по ссылке откройте студию в этом браузере по
            публичному адресу HTTPS. Здесь появится адрес для ChatGPT.
          </p>
        )}
        <p className="ui-sub">
          Нет доступа к плагинам или публичного адреса? Скопируйте промпт выше,
          отправьте его в чат и импортируйте ответ в формате JSON.
        </p>
        <a
          className="ui-link"
          href="https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt"
          target="_blank"
          rel="noopener noreferrer"
        >
          Справка OpenAI <ExternalLink aria-hidden="true" />
        </a>
      </div>
      <div className="ui-form">
        <h3>Как подключить в браузере</h3>
        <ol className="draft-steps">
          <li>
            Откройте{" "}
            <a
              href="https://chatgpt.com/plugins"
              target="_blank"
              rel="noopener noreferrer"
            >
              плагины ChatGPT
            </a>{" "}
            и нажмите <strong>+ → Add custom MCP server</strong>.
          </li>
          <li>
            Введите имя <strong>DiLMS</strong>, вставьте адрес MCP в поле{" "}
            <strong>Connection</strong> и выберите <strong>OAuth</strong>.
          </li>
          <li>
            Прочитайте предупреждение. Если согласны, поставьте галочку и
            нажмите <strong>Create as a plugin</strong>.
          </li>
          <li>
            Проверьте инструменты и установите плагин. Когда откроется DiLMS,
            проверьте аккаунт и разрешения, затем нажмите{" "}
            <strong>«Подключить»</strong>.
          </li>
          <li>
            В новом чате введите <strong>@</strong>, выберите{" "}
            <strong>@DiLMS</strong> и спросите «Какие действия мне доступны в
            студии?»
          </li>
        </ol>
      </div>
    </div>
  );
}

function LocalSetup({
  canRead,
  ready,
  reload,
}: {
  canRead: boolean;
  ready: boolean;
  reload: () => Promise<void>;
}) {
  const [token, setToken] = useState("");
  const tokenInput = useRef<HTMLInputElement>(null);
  const form = useSubmit(async (values) => {
    const { token } = await api<{ token: string }>("connections/create", {
      name: String(values.get("name")).trim(),
      ...permissions(values, canRead),
    });
    setToken(token);
    void reload();
  });
  return (
    <>
      <div className="draft-pair">
        <div className="ui-form">
          <h3>Настройки клиента</h3>
          <p className="ui-sub">
            В настройках Codex или другого MCP-клиента укажите адрес и добавьте
            ключ как Bearer-токен. Не отправляйте ключ в чат.
          </p>
          <ServerAddress />
        </div>
        <form
          className="ui-form"
          onSubmit={form.submit}
          key={token ? "issued" : "create"}
        >
          <h3>Новый ключ</h3>
          <p className="ui-sub">
            По умолчанию клиент может читать доступные вам черновики и создавать
            новые.
          </p>
          <label>
            Название ключа
            <input
              name="name"
              required
              maxLength={80}
              pattern=".*\S.*"
              placeholder="Например, рабочий ноутбук"
            />
          </label>
          {canRead && <PermissionFields />}
          <Message error={form.error} />
          <button
            className="ui-btn"
            type="submit"
            disabled={!ready || form.busy}
          >
            <KeyRound />
            Создать ключ для локального клиента
          </button>
        </form>
      </div>
      {token && (
        <Modal title="Ключ создан" onClose={() => setToken("")}>
          <div className="ui-form">
            <p>
              Скопируйте ключ в настройки вашего клиента. После закрытия окна
              посмотреть его снова не получится.
            </p>
            <label>
              Ключ доступа
              <input
                readOnly
                ref={tokenInput}
                value={token}
                spellCheck={false}
                autoComplete="off"
                onFocus={(e) => e.target.select()}
              />
            </label>
            <CopyButton
              text={token}
              label="Скопировать ключ"
              selectOnFailure={() => tokenInput.current?.select()}
            />
            <button
              type="button"
              className="ui-link"
              onClick={() => setToken("")}
            >
              Готово
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

function ConnectionBody({ kind, teacher }: SectionProps) {
  const { data, error, loading, reload } =
    useResource<ConnectionsState>("connections");
  const connections = data?.connections.filter((item) => item.kind === kind);
  const local = kind === "local";
  const [target, setTarget] = useState<Connection | null>(null);
  const [editing, setEditing] = useState<Connection | null>(null);
  const canRead = teacher && data?.can_read_lessons === true;
  useEffect(() => {
    // ChatGPT completes authorization in a separate tab.
    if (local) return;
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [local, reload]);
  return (
    <div className="ui-stack">
      {local ? (
        <LocalSetup canRead={canRead} ready={!!data} reload={reload} />
      ) : (
        <ChatGPTSetup />
      )}
      <div className="ui-between">
        <h3>{local ? "Локальные ключи" : "Активные подключения"}</h3>
        <Refresh
          loading={loading}
          reload={reload}
          label={local ? "Обновить ключи" : "Обновить подключения"}
        />
      </div>
      <Message error={error} />
      {connections &&
        (connections.length ? (
          <ul className="draft-list">
            {connections.map((c) => (
              <li key={c.id} className="ui-between">
                <div>
                  <strong>{c.name}</strong>
                  <p className="ui-sub">
                    {stamp(c.created_at)} — {stamp(c.expires_at)}
                  </p>
                  <p className="ui-detail">
                    {[
                      "Чтение и создание черновиков",
                      c.read_lessons && "материалы и статусы уроков",
                      c.read_answers && "отправленные ответы",
                      c.read_notes && "личные заметки к урокам",
                      c.read_profile_notes &&
                        "личные заметки из профилей учеников",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {canRead && c.editable === false && (
                    <p className="ui-detail">
                      Чтобы изменить разрешения, отзовите доступ и подключите
                      ChatGPT заново.
                    </p>
                  )}
                </div>
                <div className="ui-row draft-access-actions">
                  {canRead && c.editable === true && (
                    <button
                      className="ui-btn ui-soft"
                      type="button"
                      onClick={() => setEditing(c)}
                    >
                      Изменить доступ
                    </button>
                  )}
                  <button
                    className="ui-link"
                    type="button"
                    onClick={() => setTarget(c)}
                  >
                    Отозвать
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ui-sub">
            {local ? "Пока нет ключей." : "ChatGPT пока не подключён."}
          </p>
        ))}
      {canRead && editing?.editable === true && (
        <EditAccess
          connection={editing}
          close={() => setEditing(null)}
          reload={reload}
        />
      )}
      {target && (
        <Confirmation
          title="Отозвать доступ?"
          actionLabel={local ? "Отозвать ключ" : "Отозвать доступ"}
          onClose={() => setTarget(null)}
          onConfirm={async () => {
            await api("connections/revoke", { id: target.id });
            await reload();
          }}
        >
          <p>Подключение «{target.name}» потеряет доступ к DiLMS.</p>
        </Confirmation>
      )}
    </div>
  );
}
