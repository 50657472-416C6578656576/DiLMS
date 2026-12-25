import { useEffect, useRef, useState } from "react";
import {
  ExternalLink,
  Globe,
  KeyRound,
  Plug,
  RadioTower,
  Terminal,
} from "lucide-react";
import { TunnelStatus, type TunnelInfo } from "../TunnelStatus";
import { api, ApiError } from "../api";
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
  tunnels: TunnelInfo[];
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

function OAuthValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="draft-oauth-value" role="group" aria-label={label}>
      <strong>{label}</strong>
      <CopyButton text={value} label="Копировать" soft />
      <code dir="ltr">{value}</code>
    </div>
  );
}

// Keep in sync with CALLBACK and CALLBACK_ID in studio/mcp_oauth.py.
const callbackPattern =
  /^https:\/\/chatgpt\.com\/(?:connector_platform_oauth_redirect|connector\/oauth\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127})$/;

function OAuthRegistration({ scope }: { scope: string }) {
  const [client, setClient] = useState<{ id: string; scope: string }>();
  const output = useRef<HTMLInputElement>(null);
  const { submit, error, clearError, busy } = useSubmit(async (form) => {
    const callback = String(form.get("callback") ?? "").trim();
    const invalid =
      "Вставьте Callback URL из ChatGPT без изменений. Поддерживаются только адреса https://chatgpt.com для OAuth.";
    if (!callbackPattern.test(callback)) throw new ApiError(400, invalid);

    // Public OAuth endpoint, independent of the signed-in browser session.
    const response = await fetch("/oauth/register", {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        redirect_uris: [callback],
        token_endpoint_auth_method: "none",
        scope,
      }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || typeof data?.client_id !== "string" || !data.client_id)
      throw new ApiError(
        response.status,
        data?.error === "invalid_redirect_uri"
          ? invalid
          : "Не удалось получить Client ID. Повторите попытку.",
      );
    setClient({ id: data.client_id, scope });
  });
  return (
    <details className="draft-oauth-registration">
      <summary>
        Получить Client ID вручную, если автоматическая регистрация недоступна
      </summary>
      <div className="draft-oauth-grid">
        <div>
          <p>
            Выберите в ChatGPT <strong>User-Defined OAuth Client</strong> и
            скопируйте оттуда <strong>Callback URL</strong>. Для поля{" "}
            <strong>Token endpoint auth method</strong> выберите вариант ниже.
            Поле <strong>Client Secret</strong> оставьте пустым.
          </p>
          <OAuthValue label="Token endpoint auth method" value="none" />
          <p className="ui-sub">Используйте те же Base scopes, что и выше.</p>
        </div>
        <form className="ui-form" noValidate onSubmit={submit}>
          <label>
            Callback URL
            <input
              type="url"
              name="callback"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://chatgpt.com/…"
              disabled={busy}
              required
              onChange={() => {
                setClient(undefined);
                clearError();
              }}
            />
          </label>
          <Message error={error} />
          {client?.scope === scope ? (
            <>
              <label>
                Client ID
                <input
                  ref={output}
                  autoFocus
                  readOnly
                  value={client.id}
                  onFocus={(event) => event.target.select()}
                />
              </label>
              <CopyButton
                text={client.id}
                label="Скопировать Client ID"
                soft
                selectOnFailure={() => output.current?.select()}
              />
              <p role="status" className="ui-sub">
                Вставьте Client ID в ChatGPT. После создания плагина нажмите
                «Подключить».
              </p>
            </>
          ) : (
            <>
              {client && (
                <p role="status">
                  Набор разрешений изменился. Получите Client ID заново.
                </p>
              )}
              <button type="submit" className="ui-btn" disabled={busy}>
                {busy ? "Получаем Client ID…" : "Получить Client ID"}
              </button>
            </>
          )}
        </form>
      </div>
    </details>
  );
}

const readScopes = {
  "lessons:read": "Материалы и статусы уроков",
  "answers:read": "Отправленные ответы учеников",
  "notes:read": "Личные заметки к урокам",
  "profile_notes:read": "Личные заметки из профилей учеников",
};

function OAuthSettings({ teacher }: { teacher: boolean }) {
  const { origin } = location;
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const scope = [
    "drafts",
    ...Object.keys(readScopes).filter((key) => teacher && selected[key]),
  ].join(" ");
  return (
    <>
      <p className="draft-advice">
        Убедитесь, что адрес MCP открывается из интернета по HTTPS. Если ChatGPT
        не может связаться с сервером, ручной ввод адресов не поможет.
      </p>
      <p className="ui-sub">
        Сначала попробуйте автоматическую настройку OAuth в ChatGPT (CIMD). Если
        она недоступна, откройте «Расширенные настройки OAuth». Заполните{" "}
        <strong>Registration URL</strong>, чтобы стал доступен вариант{" "}
        <strong>Dynamic Client Registration (DCR)</strong>. Выберите его и
        заполните остальные поля.
      </p>
      <div className="draft-oauth-grid">
        <div>
          <OAuthValue
            label="Registration URL"
            value={origin + "/oauth/register"}
          />
          <OAuthValue label="Auth URL" value={origin + "/oauth/authorize"} />
          <OAuthValue label="Token URL" value={origin + "/oauth/token"} />
          <OAuthValue label="Authorization server base" value={origin} />
          <OAuthValue label="Resource" value={origin + "/mcp"} />
        </div>
        <div className="ui-form">
          <p>
            Включите <strong>Server supports PKCE (S256)</strong>. Оставьте{" "}
            <strong>OIDC</strong> выключенным.
          </p>
          <p className="ui-sub">
            Для чтения и создания черновиков достаточно <code>drafts</code>.
          </p>
          {teacher && (
            <fieldset>
              <legend>Дополнительные разрешения на чтение</legend>
              {Object.entries(readScopes).map(([key, title]) => (
                <label key={key} className="ui-check">
                  <input
                    type="checkbox"
                    checked={!!selected[key]}
                    disabled={
                      key !== "lessons:read" && !selected["lessons:read"]
                    }
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setSelected(
                        key === "lessons:read" && !checked
                          ? {}
                          : { ...selected, [key]: checked },
                      );
                    }}
                  />
                  {title}
                </label>
              ))}
              <small>
                Для ответов и заметок нужны уроки. Вы подтвердите доступ в DiLMS
                при подключении.
              </small>
            </fieldset>
          )}
          <OAuthValue label="Base scopes" value={scope.split(" ").join(", ")} />
        </div>
      </div>
      <OAuthRegistration scope={scope} />
    </>
  );
}

function AddPluginStep() {
  return (
    <li>
      Откройте{" "}
      <a
        href="https://chatgpt.com/plugins"
        target="_blank"
        rel="noopener noreferrer"
      >
        Плагины ChatGPT
      </a>{" "}
      → «Добавить» → «Добавить пользовательский сервер MCP».
    </li>
  );
}

function ConnectStep({ teacher }: { teacher: boolean }) {
  return (
    <li>
      Прочитайте предупреждение. Если согласны, нажмите «Создать в виде плагина»
      → «Подключить». Проверьте аккаунт и подтвердите доступ в DiLMS.
      {teacher
        ? " Если плагин запросил уроки, ответы или заметки, выберите, чем поделиться."
        : " Администратору доступны только его черновики."}
    </li>
  );
}

type SetupProps = {
  teacher: boolean;
  tunnels?: TunnelInfo[];
  loading: boolean;
  reload: () => void;
};

function TunnelSetup({ teacher, tunnels, loading, reload }: SetupProps) {
  const online = tunnels?.some((t) => t.status === "online");
  return (
    <section className="draft-method" aria-labelledby="setup-tunnel">
      <div className="draft-method-info">
        <h3 id="setup-tunnel" className="ui-row">
          <RadioTower aria-hidden="true" />
          Через туннель OpenAI
        </h3>
        {tunnels === undefined ? (
          <p className="ui-sub" role="status">
            {loading
              ? "Загружаем туннели…"
              : "Не удалось получить список туннелей."}
          </p>
        ) : !tunnels.length ? (
          <p className="ui-sub">
            В студии пока нет туннелей.{" "}
            {teacher ? (
              "Попросите администратора добавить туннель для вашего рабочего пространства ChatGPT."
            ) : (
              <>
                Добавьте туннель в{" "}
                <a className="ui-link" href="#today">
                  технической панели
                </a>
                .
              </>
            )}
          </p>
        ) : (
          <>
            <ul className="draft-tunnels">
              {tunnels.map((tunnel) => (
                <li key={tunnel.tunnel_id} aria-label={tunnel.name}>
                  <div className="ui-between">
                    <strong>{tunnel.name}</strong>
                    <TunnelStatus value={tunnel.status} />
                  </div>
                  <code dir="ltr">{tunnel.tunnel_id}</code>
                  <CopyButton
                    text={tunnel.tunnel_id}
                    label="Скопировать ID"
                    soft
                  />
                </li>
              ))}
            </ul>
            {!online && (
              <p className="ui-sub">
                {tunnels.some((t) => t.status === "pending") ? (
                  "Дождитесь статуса «На связи» и обновите список."
                ) : teacher ? (
                  "Попросите администратора проверить подключение туннеля."
                ) : (
                  <>
                    Проверьте туннель в{" "}
                    <a className="ui-link" href="#today">
                      технической панели
                    </a>
                    .
                  </>
                )}
              </p>
            )}
          </>
        )}
        <Refresh loading={loading} reload={reload} label="Обновить статус" />
      </div>
      <ol className="draft-steps">
        <AddPluginStep />
        <li>
          Назовите плагин, например <strong>DiLMS Tunnel</strong>. Выберите{" "}
          <strong>«Туннель»</strong> и вставьте ID туннеля со статусом «На
          связи». Ключ API в ChatGPT вводить не нужно.
        </li>
        <li>
          Выберите <strong>OAuth</strong>. Дождитесь автоматической настройки
          CIMD. Для доступа только к черновикам оставьте <code>drafts</code> в
          Default scopes и укажите его в Base scopes.
        </li>
        <ConnectStep teacher={teacher} />
      </ol>
      <p className="ui-detail draft-method-note">
        Если ChatGPT не находит ID, проверьте привязку туннеля к вашему рабочему
        пространству и права Tunnels Read и Use.
      </p>
    </section>
  );
}

function DirectSetup({ teacher }: { teacher: boolean }) {
  const advanced = useRef<HTMLDetailsElement>(null);
  const showAddress =
    location.protocol === "https:" &&
    !/(^|\.)localhost\.?$|^127\.|^\[::1\]$/.test(location.hostname);
  function showSettings() {
    if (!advanced.current) return;
    advanced.current.open = true;
    advanced.current.querySelector("summary")?.focus({ preventScroll: true });
    advanced.current.scrollIntoView({ block: "start" });
  }
  return (
    <section className="draft-method" aria-labelledby="setup-direct">
      <div className="draft-method-info ui-form">
        <h3 id="setup-direct" className="ui-row">
          <Globe aria-hidden="true" />
          По IP или домену
        </h3>
        {showAddress ? (
          <>
            <p className="ui-sub">
              Для прямого подключения ChatGPT должен иметь доступ к студии по
              HTTPS.
            </p>
            <ServerAddress />
          </>
        ) : (
          <p className="draft-advice">
            Откройте студию по публичному адресу HTTPS. Здесь появится адрес MCP
            для ChatGPT.
          </p>
        )}
      </div>
      <ol className="draft-steps">
        <AddPluginStep />
        <li>
          Введите имя <strong>DiLMS</strong>. Выберите{" "}
          <strong>«URL-адрес сервера»</strong> и вставьте полный адрес MCP
          вместе с <code>/mcp</code>.
        </li>
        <li>
          Выберите <strong>OAuth</strong> и дождитесь автоматической настройки.
          {showAddress && (
            <>
              {" "}
              Если ChatGPT не нашёл параметры, откройте{" "}
              <button
                type="button"
                aria-controls="draft-oauth"
                onClick={showSettings}
              >
                Расширенные настройки OAuth
              </button>
              .
            </>
          )}
        </li>
        <ConnectStep teacher={teacher} />
      </ol>
      {showAddress && (
        <details ref={advanced} id="draft-oauth" className="draft-oauth">
          <summary>Если ChatGPT не нашёл настройки OAuth</summary>
          <OAuthSettings teacher={teacher} />
        </details>
      )}
    </section>
  );
}

function ChatGPTSetup(props: SetupProps) {
  return (
    <div className="draft-methods">
      <TunnelSetup {...props} />
      <DirectSetup teacher={props.teacher} />
      <div className="ui-between draft-check">
        <p className="ui-sub">
          Для проверки выберите свой плагин в новом чате, например{" "}
          <strong>@DiLMS Tunnel</strong> или <strong>@DiLMS</strong>, и
          попросите «Вызови get_workspace и покажи поля role и permissions».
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
            ключ как Bearer-токен. Этот ключ подходит только для вашего клиента.
            Не используйте его для туннеля и не отправляйте в чат.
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
        <ChatGPTSetup
          teacher={teacher}
          tunnels={data ? (data.tunnels ?? []) : undefined}
          loading={loading}
          reload={reload}
        />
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
