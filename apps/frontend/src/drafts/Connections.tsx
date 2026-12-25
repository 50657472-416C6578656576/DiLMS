import { useRef, useState } from "react";
import { KeyRound, Plug } from "lucide-react";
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
  const [open, setOpen] = useState(false);
  return (
    <details
      className="ui-card draft-mcp"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <Plug />
        Подключение MCP
      </summary>
      {open && <ConnectionBody teacher={teacher} />}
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

function ConnectionBody({ teacher }: { teacher: boolean }) {
  const url = location.origin + "/mcp";
  const { data, error, loading, reload } =
    useResource<ConnectionsState>("connections");
  const [target, setTarget] = useState<Connection | null>(null);
  const [token, setToken] = useState("");
  const tokenInput = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<Connection | null>(null);
  const canRead = teacher && data?.can_read_lessons === true;
  const form = useSubmit(async (values) => {
    const { token } = await api<{ token: string }>("connections/create", {
      name: String(values.get("name")).trim(),
      ...permissions(values, canRead),
    });
    setToken(token);
    void reload();
  });
  return (
    <div className="ui-stack">
      <div className="draft-pair">
        <div className="ui-form">
          <h3>Приложение в ChatGPT</h3>
          <p className="ui-sub">
            Подключите DiLMS как приложение MCP. Укажите адрес сервера, выберите
            OAuth и подтвердите доступ в DiLMS. Вставлять ключ в чат не нужно.
          </p>
          <label>
            Адрес MCP
            <input readOnly value={url} onFocus={(e) => e.target.select()} />
          </label>
          <CopyButton text={url} label="Скопировать адрес" soft />
          <small>
            На локальном стенде используйте Codex с ключом для локального
            клиента. Для веб-версии ChatGPT нужен доступный из интернета адрес
            HTTPS.
          </small>
        </div>
        <form
          className="ui-form"
          onSubmit={form.submit}
          key={token ? "issued" : "create"}
        >
          <h3>Локальный клиент</h3>
          <p className="ui-sub">
            Укажите этот же адрес и используйте ключ в качестве Bearer-токена.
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
            disabled={!data || form.busy}
          >
            <KeyRound />
            Создать ключ для локального клиента
          </button>
        </form>
      </div>
      <div className="ui-between">
        <h3>Активные подключения</h3>
        <Refresh
          loading={loading}
          reload={reload}
          label="Обновить подключения"
        />
      </div>
      <Message error={error} />
      {data &&
        (data.connections.length ? (
          <ul className="draft-list">
            {data.connections.map((c) => (
              <li key={c.id} className="ui-between">
                <div>
                  <strong>{c.name}</strong>
                  <p className="ui-sub">
                    Создан {stamp(c.created_at)} · до {stamp(c.expires_at)}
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
                      Для изменения прав OAuth отзовите доступ и подтвердите
                      подключение заново.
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
          <p className="ui-sub">Пока нет подключений.</p>
        ))}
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
          actionLabel="Отозвать ключ"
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
