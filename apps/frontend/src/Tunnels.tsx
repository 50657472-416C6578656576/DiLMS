import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { api, ApiError } from "./api";
import {
  Confirmation,
  CopyButton,
  Refresh,
  stamp,
  useResource,
} from "./drafts/shared";
import { errorText, FormActions, Message, Modal, useSubmit } from "./studio";

const endpoint = "admin/tunnels";
const platform = "https://platform.openai.com/settings/organization/tunnels";
const keys = "https://platform.openai.com/settings/organization/api-keys";
const status = {
  pending: "Ожидает подключения",
  online: "На связи",
  offline: "Нет связи",
  disabled: "Выключен",
  error: "Ошибка подключения",
};

type Tunnel = {
  id: number;
  name: string;
  tunnel_id: string;
  enabled: boolean;
  status: keyof typeof status;
  last_seen: string | null;
};
type Snapshot = { tunnels: Tunnel[]; available: boolean; limit?: number };
type Dialog =
  { action: "create" } | { action: "rotate" | "delete"; tunnel: Tunnel };
type Change =
  | { action: "create"; name: string; tunnel_id: string; api_key: string }
  | { action: "rotate"; id: number; api_key: string }
  | { action: "enable" | "disable" | "delete"; id: number };

function Setup() {
  return (
    <details className="tunnel-guide">
      <summary>Как настроить туннель</summary>
      <ol>
        <li>
          В{" "}
          <a href={platform} target="_blank" rel="noopener noreferrer">
            OpenAI Platform
          </a>{" "}
          создайте туннель с правами Tunnels Read и Manage. Свяжите его с
          организацией Platform и нужным рабочим пространством ChatGPT.
          Скопируйте Tunnel ID.
        </li>
        <li>
          Создайте{" "}
          <a href={keys} target="_blank" rel="noopener noreferrer">
            отдельный ограниченный ключ проекта
          </a>{" "}
          с правами Tunnels Read и Use. Нажмите «Добавить туннель» и укажите ID
          и ключ. Адрес MCP уже задан на сервере.
        </li>
        <li>
          Обновите статус. Когда туннель выйдет на связь, передайте
          преподавателю только ID. В разделе{" "}
          <a href="#drafts">«Материалы из чата»</a> каждый пользователь отдельно
          подключает ChatGPT через OAuth. Туннель сам по себе не даёт прав на
          данные.
        </li>
      </ol>
      <a
        href="https://developers.openai.com/api/docs/guides/secure-mcp-tunnels"
        target="_blank"
        rel="noopener noreferrer"
      >
        Инструкция OpenAI
      </a>
    </details>
  );
}

function Credentials({
  tunnel,
  save,
  close,
}: {
  tunnel?: Tunnel;
  save: (change: Change) => Promise<void>;
  close: () => void;
}) {
  const key = useRef<HTMLInputElement>(null);
  const { submit, busy, error } = useSubmit(async (form) => {
    // Keep the secret out of React state, form serialization and the DOM after submit.
    const api_key = key.current!.value.trim();
    key.current!.value = "";
    const name = String(form.get("name") ?? "").trim();
    if (!tunnel && name.includes("sk-"))
      throw new ApiError(400, "Укажите название без ключа и префикса sk-.");
    if (
      !/^sk-[A-Za-z0-9_-]{16,509}$/.test(api_key) ||
      api_key.startsWith("sk-admin-")
    )
      throw new ApiError(
        400,
        "Введите ограниченный ключ проекта OpenAI с префиксом sk-. Административный ключ не подходит.",
      );
    await save(
      tunnel
        ? { action: "rotate", id: tunnel.id, api_key }
        : {
            action: "create",
            name,
            tunnel_id: String(form.get("tunnel_id")).trim(),
            api_key,
          },
    );
    close();
  });
  const cancel = () => {
    if (!busy) close();
  };
  return (
    <Modal
      title={tunnel ? "Сменить ключ" : "Добавить туннель"}
      onClose={cancel}
    >
      <form className="ui-form" autoComplete="off" onSubmit={submit}>
        {tunnel ? (
          <p>
            Новый ключ заменит ключ туннеля «{tunnel.name}». После проверки
            связи отзовите прежний ключ в Platform.
          </p>
        ) : (
          <>
            <label>
              Название
              <input
                name="name"
                required
                maxLength={60}
                pattern=".*\S.*"
                disabled={busy}
                placeholder="Например, рабочее пространство студии"
              />
            </label>
            <label>
              Tunnel ID
              <input
                name="tunnel_id"
                required
                disabled={busy}
                spellCheck={false}
                autoCapitalize="none"
                placeholder="tunnel_…"
                pattern="tunnel_(?:[a-z0-9]{4}_)?[a-z0-9]{32}"
                title="Скопируйте идентификатор целиком из OpenAI Platform. Он начинается с tunnel_."
              />
            </label>
            <small className="ui-help">
              Скопируйте ID из{" "}
              <a
                className="ui-link"
                href={platform}
                target="_blank"
                rel="noopener noreferrer"
              >
                настроек туннелей OpenAI
              </a>
              .
            </small>
          </>
        )}
        <label>
          Runtime API key
          <input
            ref={key}
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            autoCapitalize="none"
            required
            disabled={busy}
            placeholder="sk-…"
          />
        </label>
        <small className="ui-help">
          Используйте{" "}
          <a
            className="ui-link"
            href={keys}
            target="_blank"
            rel="noopener noreferrer"
          >
            отдельный ключ проекта
          </a>{" "}
          только с правами Tunnels Read и Use. После сохранения посмотреть ключ
          в DiLMS нельзя. Не отправляйте его в чат.
        </small>
        <FormActions busy={busy} error={error} onCancel={cancel}>
          {tunnel ? "Сохранить новый ключ" : "Добавить"}
        </FormActions>
      </form>
    </Modal>
  );
}

export function Tunnels({ notify }: { notify: (message: string) => void }) {
  const { data, error, loading, reload, replace } =
    useResource<Snapshot>(endpoint);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [changing, setChanging] = useState(false);
  const [failure, setFailure] = useState("");
  const busy = loading || changing;
  const full = data?.limit !== undefined && data.tunnels.length >= data.limit;
  const close = () => setDialog(null);
  const pending = data?.tunnels.some((tunnel) => tunnel.status === "pending");
  useEffect(() => {
    if (!pending || busy || dialog || error) return;
    const timer = window.setTimeout(() => void reload(), 6000);
    return () => window.clearTimeout(timer);
  }, [pending, busy, dialog, error, reload]);

  async function save(change: Change) {
    setChanging(true);
    setFailure("");
    try {
      replace(await api<Snapshot>(endpoint, change));
      notify(
        {
          create: "Туннель добавлен",
          rotate: "Ключ заменён",
          delete: "Туннель удалён из DiLMS",
          enable: "Туннель включён",
          disable: "Туннель выключен",
        }[change.action],
      );
    } catch (e) {
      if (e instanceof ApiError && [401, 403, 404, 503].includes(e.status)) {
        close();
        setFailure(errorText(e));
        void reload();
      }
      throw e;
    } finally {
      setChanging(false);
    }
  }

  return (
    <section className="ui-card admin-tunnels" aria-label="Туннели OpenAI">
      <div className="ui-between">
        <h2>Туннели OpenAI</h2>
        <div className="ui-row">
          <Refresh
            label="Обновить статус"
            loading={busy}
            reload={() => {
              setFailure("");
              void reload();
            }}
          />
          {data?.available && !full && (
            <button
              type="button"
              className="ui-btn"
              disabled={busy}
              onClick={() => setDialog({ action: "create" })}
            >
              <Plus /> Добавить туннель
            </button>
          )}
        </div>
      </div>
      <Message error={failure || error} />
      {data && (
        <>
          {!data.available ? (
            <p className="ui-sub">
              Сервис туннелей не настроен или временно недоступен. Проверьте его
              на сервере и обновите статус.
            </p>
          ) : (
            <>
              {!data.tunnels.length && (
                <p className="ui-sub">
                  Пока нет туннелей. Через них ChatGPT может обращаться к
                  MCP-серверу DiLMS.
                </p>
              )}
              {full && (
                <p className="ui-sub">
                  Достигнут лимит туннелей в студии ({data.limit}).
                </p>
              )}
              <Setup />
            </>
          )}
          {data.tunnels.length > 0 && (
            <ul>
              {data.tunnels.map((tunnel) => (
                <li key={tunnel.id} aria-label={tunnel.name}>
                  <div className="tunnel-info">
                    <div className="ui-row">
                      <h3>{tunnel.name}</h3>
                      <span
                        className="tunnel-status"
                        data-status={tunnel.status}
                        role="status"
                      >
                        {status[tunnel.status]}
                      </span>
                    </div>
                    <code>{tunnel.tunnel_id}</code>
                    <p className="ui-detail">
                      {tunnel.last_seen
                        ? "Последняя связь · " + stamp(tunnel.last_seen)
                        : "Связи ещё не было"}
                    </p>
                  </div>
                  <div className="ui-row">
                    <CopyButton
                      text={tunnel.tunnel_id}
                      label="Скопировать ID"
                      soft
                    />
                    <button
                      className="ui-btn ui-soft"
                      type="button"
                      disabled={busy || (!data.available && !tunnel.enabled)}
                      onClick={() =>
                        void save({
                          action: tunnel.enabled ? "disable" : "enable",
                          id: tunnel.id,
                        }).catch((e) => setFailure(errorText(e)))
                      }
                    >
                      {tunnel.enabled ? "Выключить" : "Включить"}
                    </button>
                    {data.available && (
                      <button
                        className="ui-btn ui-soft"
                        type="button"
                        disabled={busy}
                        onClick={() => setDialog({ action: "rotate", tunnel })}
                      >
                        Сменить ключ
                      </button>
                    )}
                    <button
                      className="ui-link tunnel-delete"
                      type="button"
                      disabled={busy}
                      onClick={() => setDialog({ action: "delete", tunnel })}
                    >
                      Удалить
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {dialog?.action === "delete" ? (
        <Confirmation
          title="Удалить туннель из DiLMS?"
          actionLabel="Удалить из DiLMS"
          onClose={close}
          onConfirm={() => save({ action: "delete", id: dialog.tunnel.id })}
        >
          <p>
            DiLMS отключит туннель «{dialog.tunnel.name}» и удалит его ключ из
            студии. Туннель и ключ в OpenAI Platform останутся. При
            необходимости удалите их там отдельно.
          </p>
          <p>
            Подключения OAuth, привязанные к ID этого туннеля, будут отозваны.
            Прямые подключения отзываются отдельно в «Материалах из чата».
          </p>
        </Confirmation>
      ) : (
        dialog &&
        data?.available && (
          <Credentials
            tunnel={dialog.action === "rotate" ? dialog.tunnel : undefined}
            save={save}
            close={close}
          />
        )
      )}
    </section>
  );
}
