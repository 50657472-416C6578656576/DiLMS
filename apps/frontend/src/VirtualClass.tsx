import { lazy, Suspense, useState } from "react";
import { MessagesSquare, Presentation, Radio, Square } from "lucide-react";
import { api } from "./api";
import { ClassConfirm } from "./ClassConfirm";
import type { Room } from "./types";
import { ErrorBox, useOperation, type Load } from "./classroom/common";
import "./virtual.css";

const Board = lazy(() => import("./board").then((m) => ({ default: m.Board })));
const Chat = lazy(() =>
  import("./chat").then((m) => ({ default: m.LessonChat })),
);
const Video = lazy(() =>
  import("./calls").then((m) => ({ default: m.VideoCall })),
);

type Tool = "board" | "chat";
type Props = {
  room: Room;
  teacher: boolean;
  load: Load;
  sync: Record<Tool | "incoming", number>;
};

export function VirtualClass({ room, teacher, load, sync }: Props) {
  const { lesson, classroom } = room;
  const [tool, select] = useState<Tool | null>(null);
  const [seen, mount] = useState({ board: false, chat: false });
  const [read, clear] = useState(sync.incoming);
  const { busy, error, run } = useOperation();
  if (!classroom) return null;
  const { open, epoch, relay } = classroom;
  const planned = lesson.status === "planned";
  const history = epoch > 0;
  if (!open && !history && (!planned || !teacher)) return null;

  function choose(name: Tool) {
    mount((s) => ({ ...s, [name]: true }));
    if (name === "chat" || tool === "chat") clear(sync.incoming);
    select(tool === name ? null : name);
  }
  async function toggle() {
    try {
      await api("room/" + lesson.id + "/class", {
        open: !open,
        epoch,
        revision: lesson.revision,
      });
    } finally {
      await load();
    }
  }

  const props = { lid: lesson.id, teacher, epoch, writable: open };
  return (
    <section
      className={"virtual-class" + (open ? " is-live" : "")}
      aria-label="Виртуальный класс"
    >
      <div className="cr-between">
        <div className="cr-row">
          {open && (
            <span className="vc-live">
              <Radio size={16} />
              Класс открыт
            </span>
          )}
          {!open && (
            <strong>{history ? "История класса" : "Виртуальный класс"}</strong>
          )}
          {(open || history) && (
            <>
              <button
                type="button"
                className="cr-button"
                aria-pressed={tool === "board"}
                onClick={() => choose("board")}
              >
                <Presentation size={16} /> Доска
              </button>
              <button
                type="button"
                className="cr-button"
                aria-pressed={tool === "chat"}
                onClick={() => choose("chat")}
              >
                <MessagesSquare size={16} /> Чат
                {tool !== "chat" && sync.incoming > read && (
                  <i className="vc-unread" title="В чате есть изменения" />
                )}
              </button>
            </>
          )}
        </div>
        {teacher && planned && open && (
          <ClassConfirm
            key={[epoch, lesson.revision].join("/")}
            className="cr-button cr-quiet"
            question="Закрыть виртуальный класс?"
            detail="Звонок прервётся. Доска и чат останутся в истории."
            onConfirm={() => void run(toggle)}
            disabled={busy}
          >
            <Square size={14} /> Закрыть класс
          </ClassConfirm>
        )}
        {teacher && planned && !open && (
          <button
            className="cr-button cr-primary"
            type="button"
            onClick={() => void run(toggle)}
            disabled={busy}
          >
            <Radio size={16} /> Открыть класс
          </button>
        )}
      </div>
      {!open && teacher && planned && (
        <p className="cr-muted">
          Для звонка, общей доски и чата откройте класс. Камера и микрофон
          включаются отдельно при входе в звонок.
        </p>
      )}
      <ErrorBox message={error} />
      {open && (
        <>
          <p className="cr-muted">
            {relay
              ? "Связь через сервер студии"
              : "При прямой связи собеседнику может быть виден ваш IP-адрес"}{" "}
            · Без записи · До{" "}
            {classroom.until &&
              new Date(classroom.until).toLocaleTimeString("ru-RU", {
                hour: "2-digit",
                minute: "2-digit",
              })}{" "}
            по времени устройства
          </p>
          <Suspense fallback={<p role="status">Готовим звонок…</p>}>
            <Video
              key={lesson.id + "/" + epoch}
              lid={lesson.id}
              epoch={epoch}
              teacher={teacher}
            />
          </Suspense>
        </>
      )}
      {seen.board && (
        <div hidden={tool !== "board"}>
          <Suspense fallback={<p role="status">Загружаем доску…</p>}>
            <Board {...props} sync={sync.board} />
          </Suspense>
        </div>
      )}
      {seen.chat && (
        <div hidden={tool !== "chat"}>
          <Suspense fallback={<p role="status">Загружаем чат…</p>}>
            <Chat {...props} sync={sync.chat} />
          </Suspense>
        </div>
      )}
    </section>
  );
}
