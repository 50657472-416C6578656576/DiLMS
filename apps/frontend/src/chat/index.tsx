import { useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, Send, Trash2 } from "lucide-react";
import { api, ApiError, requestId } from "../api";
import { ClassConfirm } from "../ClassConfirm";
import { ErrorBox, useOperation } from "../classroom/common";
import { useUnsavedChanges } from "../navigation";
import { useHistory, type Message } from "./useHistory";
import "./chat.css";

type Props = {
  lid: number;
  epoch: number;
  teacher: boolean;
  writable: boolean;
  sync: number;
};

const localTime = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export function LessonChat(props: Props) {
  // Drafts, retry keys and cursors belong to this participant in this lesson.
  return <Chat key={props.lid + "/" + props.teacher} {...props} />;
}

function Chat({ lid, epoch, teacher, writable, sync }: Props) {
  const path = "room/" + lid + "/chat";
  const history = useHistory(path, sync, epoch);
  const write = useOperation();
  const page = useOperation();
  const [draft, setDraft] = useState("");
  const retry = useRef<{ text: string; request_id: string } | null>(null);
  useUnsavedChanges(!history.revoked && (draft.length > 0 || write.busy));
  const length = Array.from(draft).length;
  const canSend =
    writable &&
    history.ready &&
    !write.busy &&
    length <= 2000 &&
    /[^\p{C}\s]/u.test(draft);
  const viewport = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [away, setAway] = useState(false);
  const anchor = useRef<{ row: HTMLElement; top: number } | null>(null);

  function toLatest() {
    const box = viewport.current;
    follow.current = true;
    setAway(false);
    if (box) box.scrollTop = box.scrollHeight;
  }

  useLayoutEffect(() => {
    const box = viewport.current;
    if (!box || !box.clientHeight) return;
    if (anchor.current) {
      const { row, top } = anchor.current;
      box.scrollTop += row.offsetTop - top;
      anchor.current = null;
    } else if (follow.current) {
      toLatest();
    }
  }, [history.messages]);

  useLayoutEffect(() => {
    const box = viewport.current;
    if (!box) return;
    // The panel can be hidden while the board is open.
    const observer = new ResizeObserver(() => {
      if (box.clientHeight && follow.current) toLatest();
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [history.revoked]);

  async function previous() {
    const row = viewport.current?.querySelector<HTMLElement>(".chat-message");
    const top = row?.offsetTop ?? 0;
    await history.older();
    if (row) anchor.current = { row, top };
  }

  async function post(action: "send" | "delete", payload: object) {
    try {
      const message = await api<Message>(path + "/" + action, {
        epoch,
        expected_role: teacher ? "teacher" : "student",
        ...payload,
      });
      history.add([message]);
    } catch (e) {
      // Another tab can rotate the CSRF cookie during a write. Recheck
      // permissions with a GET before hiding the unsent draft in that case.
      if (e instanceof ApiError && e.status === 403) history.refresh.current();
      else history.checkAccess(e);
      throw e;
    }
  }

  async function send() {
    if (!canSend) return;
    const text = draft.trim();
    if (retry.current?.text !== text)
      retry.current = { text, request_id: requestId() };
    await post("send", retry.current);
    retry.current = null;
    setDraft((current) => (current === draft ? "" : current));
    toLatest();
  }

  if (history.revoked)
    return <ErrorBox message="Чат занятия недоступен. Обновите урок." />;

  return (
    <section
      className="lesson-chat cr-stack cr-close-stack"
      aria-label="Чат занятия"
    >
      {!writable && (
        <p className="cr-muted">
          Класс закрыт. Чат доступен только для чтения.
        </p>
      )}
      <div
        className="chat-log"
        ref={viewport}
        role="log"
        aria-label="Сообщения"
        tabIndex={0}
        onScroll={(event) => {
          const box = event.currentTarget;
          if (!box.clientHeight) return;
          follow.current =
            box.scrollHeight - box.clientHeight - box.scrollTop < 32;
          setAway(!follow.current);
        }}
      >
        {history.more && (
          <button
            type="button"
            className="cr-button chat-previous"
            disabled={page.busy}
            onClick={() => void page.run(previous)}
          >
            {page.busy ? "Загрузка…" : "Показать предыдущие"}
          </button>
        )}
        <ErrorBox message={page.error} />
        {!history.ready && !history.failure && (
          <p className="cr-muted">Загружаем сообщения…</p>
        )}
        {history.ready && !history.messages.length && (
          <p className="cr-muted">В этом чате пока нет сообщений.</p>
        )}
        <ol>
          {history.messages.map((m) => (
            <li
              className={"chat-message" + (m.mine ? " chat-mine" : "")}
              key={m.id}
            >
              <div className="chat-meta">
                <strong>
                  {m.mine ? "Вы" : teacher ? "Ученик" : "Преподаватель"}
                </strong>
                <time dateTime={m.created}>
                  {localTime.format(new Date(m.created))}
                </time>
                {writable && (teacher || m.mine) && m.text !== null && (
                  <ClassConfirm
                    key={[epoch, m.revision].join("/")}
                    className="cr-button cr-icon cr-quiet cr-danger"
                    aria-label="Удалить сообщение"
                    title="Удалить сообщение"
                    question="Удалить сообщение у обоих участников?"
                    detail="Восстановить текст будет нельзя."
                    disabled={write.busy}
                    onConfirm={() =>
                      void write.run(() => post("delete", { id: m.id }))
                    }
                  >
                    <Trash2 size={16} aria-hidden />
                  </ClassConfirm>
                )}
              </div>
              {m.text === null ? (
                <p className="cr-muted">Сообщение удалено</p>
              ) : (
                <p dir="auto" className="cr-copy">
                  {m.text}
                </p>
              )}
            </li>
          ))}
        </ol>
      </div>
      {away && (
        <button
          type="button"
          className="cr-button chat-latest"
          onClick={toLatest}
        >
          <ArrowDown size={16} aria-hidden /> К последним сообщениям
        </button>
      )}
      {history.failure && (
        <div className="cr-between">
          <ErrorBox message={history.failure} />
          <button
            type="button"
            className="cr-button"
            onClick={() => history.refresh.current()}
          >
            Обновить чат
          </button>
        </div>
      )}
      <ErrorBox message={write.error} />
      {(writable || draft) && (
        <form
          className="cr-stack cr-close-stack"
          onSubmit={(event) => {
            event.preventDefault();
            void write.run(send);
          }}
        >
          <textarea
            aria-label="Сообщение в чат"
            placeholder="Напишите сообщение…"
            rows={2}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={length > 2000}
            maxLength={4000}
            value={draft}
            readOnly={!writable}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                (event.ctrlKey || event.metaKey) &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                if (canSend) void write.run(send);
              }
            }}
          />
          <div className="cr-between">
            {writable ? (
              <>
                {length > 2000 ? (
                  <span className="cr-alert cr-danger" role="alert">
                    В сообщении {length} символов. Максимум 2000.
                  </span>
                ) : (
                  <span className="cr-muted">{length} / 2000</span>
                )}
                <button
                  className="cr-button cr-primary"
                  type="submit"
                  disabled={!canSend}
                  aria-keyshortcuts="Control+Enter Meta+Enter"
                >
                  <Send size={16} aria-hidden /> Отправить в чат
                </button>
              </>
            ) : (
              <>
                <span className="cr-muted">Черновик остался только у вас.</span>
                <ClassConfirm
                  key={epoch}
                  className="cr-button"
                  question="Удалить неотправленный текст?"
                  disabled={write.busy}
                  onConfirm={() => setDraft("")}
                >
                  Удалить черновик
                </ClassConfirm>
              </>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
