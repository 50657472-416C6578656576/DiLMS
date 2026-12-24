import { useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  CloudOff,
  Eye,
  ExternalLink,
  NotebookPen,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  Video,
} from "lucide-react";
import type { State } from "./types";
import { useStudio, range, lessonStatuses, zoneLabel } from "./studio";
import { useRoom } from "./classroom/useRoom";
import { linked, ErrorBox } from "./classroom/common";
import { Notes } from "./classroom/Notes";
import { BlockEditor } from "./classroom/BlockEditor";
import { Card } from "./classroom/Card";
import "./classroom.css";

type Props = {
  state: State;
  lessonId: number;
  homeworkId?: number;
  preview: boolean;
  onRefresh: () => Promise<void>;
};
export default function Classroom({
  state,
  lessonId,
  homeworkId,
  preview,
  onRefresh,
}: Props) {
  const { room, error, offline, connected, command, load } = useRoom(
    lessonId,
    preview,
    onRefresh,
  );
  const [adding, setAdding] = useState(false);
  const { open } = useStudio();
  const [notesOpen, setNotesOpen] = useState(false);
  const teacher = Boolean(state.me?.teacher && !preview);
  const student = state.students.find((s) => s.id === room?.lesson.student);
  const zone =
    (preview && student ? student.timezone : state.me?.timezone) || "UTC";
  const back = homeworkId
    ? "#work"
    : teacher && room
      ? "#student/" + room.lesson.student
      : "#calendar";
  const home = homeworkId !== undefined;
  const blocks =
    room?.blocks.filter((b) => !home || (b.id === homeworkId && b.homework)) ??
    [];
  const ids = blocks.map((b) => b.id);
  if (!room)
    return (
      <div className="classroom cr-loading">
        {error ? (
          <div className="cr-stack">
            <ErrorBox message={error} />
            <div className="cr-row">
              <a className="cr-button" href={back}>
                Назад
              </a>
              <button className="cr-button" onClick={() => void load()}>
                <RefreshCw size={16} />
                Обновить
              </button>
            </div>
          </div>
        ) : (
          <p role="status">Загружаем занятие…</p>
        )}
      </div>
    );
  const { lesson } = room;
  return (
    <div className={"classroom " + (!teacher || home ? "cr-reading" : "")}>
      <div className="cr-between">
        {preview ? (
          <span className="cr-pill">
            <Eye size={15} />
            Предпросмотр ученика
          </span>
        ) : (
          <a className="cr-muted cr-row" href={back}>
            <ArrowLeft size={16} />
            {home ? "К работам" : teacher ? room.student : "Все уроки"}
          </a>
        )}
        <div className="cr-row cr-muted" role="status">
          {offline ? (
            <>
              <CloudOff size={16} />
              Нет связи
            </>
          ) : connected ? (
            <>
              <Radio size={16} />
              Подключено
            </>
          ) : (
            <>
              <RefreshCw size={15} />
              Обновляем по таймеру
            </>
          )}
        </div>
      </div>
      <div className="cr-between cr-heading">
        <div>
          {home && (
            <div className="cr-overline">
              Домашняя работа{teacher && " · " + room.student}
            </div>
          )}
          <h1>{lesson.title}</h1>
          <div className="cr-row cr-muted">
            <span>
              {new Date(lesson.start).toLocaleDateString("ru-RU", {
                weekday: "short",
                day: "numeric",
                month: "long",
                timeZone: zone,
              })}{" "}
              · {range(lesson, zone)} · {zoneLabel(zone)}
            </span>
            {!home && (
              <span className="cr-pill cr-grey">
                {lessonStatuses[lesson.status]}
              </span>
            )}
          </div>
        </div>
        <div className="cr-row">
          {home && !preview && (
            <a className="cr-button" href={"#lesson/" + lesson.id}>
              <BookOpen size={16} />К уроку
            </a>
          )}
          {teacher && !home && (
            <>
              <button
                className="cr-button"
                onClick={() => open({ kind: "lesson", lesson })}
              >
                <Pencil size={15} />
                Изменить урок
              </button>
              <a
                className="cr-button"
                target="_blank"
                rel="noopener noreferrer"
                href={"#preview/" + lesson.id}
              >
                <Eye size={16} />
                Глазами ученика
              </a>
            </>
          )}
          {!home && !preview && linked(lesson.call_url) && (
            <a
              className="cr-button cr-primary"
              href={lesson.call_url}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Video size={16} />К звонку
              <ExternalLink size={14} />
            </a>
          )}
        </div>
      </div>
      {teacher && !home && (
        <button
          className="cr-button cr-notes-toggle"
          aria-controls="lesson-notes"
          aria-expanded={notesOpen}
          onClick={() => setNotesOpen(!notesOpen)}
        >
          <NotebookPen size={17} />
          {notesOpen ? "Закрыть записи" : "Конспект и личные заметки"}
        </button>
      )}
      <div className={"cr-shell " + (teacher && !home ? "cr-teacher" : "")}>
        <div className="cr-stack">
          {!lesson.published && (
            <div className="cr-alert cr-between">
              <span>Черновик урока. Ученик пока его не видит.</span>
              {teacher && (
                <button
                  className="cr-button"
                  onClick={() => open({ kind: "lesson", lesson })}
                >
                  Настроить публикацию
                </button>
              )}
            </div>
          )}
          {!teacher && room.summary && !home && (
            <section className="cr-panel cr-stack">
              <h2>Общий конспект</h2>
              <p className="cr-copy">{room.summary}</p>
            </section>
          )}
          {teacher && !home && blocks.length > 0 && (
            <div className="cr-between">
              <h2>Материалы · {blocks.length}</h2>
              {!adding && (
                <button
                  className="cr-button cr-primary"
                  onClick={() => setAdding(true)}
                >
                  <Plus size={17} />
                  Добавить блок
                </button>
              )}
            </div>
          )}
          {adding && (
            <BlockEditor command={command} close={() => setAdding(false)} />
          )}
          {!blocks.length && !adding && (
            <div className="cr-panel cr-stack cr-empty">
              <BookOpen size={30} />
              {home ? (
                <p>Задание недоступно.</p>
              ) : teacher ? (
                <>
                  <h2>Соберите первый блок урока</h2>
                  <p className="cr-muted">
                    Добавьте текст, материал или упражнение. Каждый блок можно
                    открыть ученику отдельно.
                  </p>
                  <button
                    className="cr-button cr-primary"
                    onClick={() => setAdding(true)}
                  >
                    <Plus size={17} />
                    Добавить блок
                  </button>
                </>
              ) : (
                <>
                  <h2>Ждём начала занятия</h2>
                  <p className="cr-muted">
                    Материалы появятся здесь, когда преподаватель откроет их.
                  </p>
                </>
              )}
            </div>
          )}
          {blocks.map((b, i) => (
            <Card
              key={b.id}
              block={b}
              teacher={teacher}
              preview={preview}
              zone={zone}
              command={command}
              load={load}
              ids={ids}
              position={i}
              home={home}
              published={lesson.published}
            />
          ))}
        </div>
        {teacher && !home && (
          <aside
            id="lesson-notes"
            className={notesOpen ? "cr-notes-open" : ""}
            aria-label="Записи к уроку"
          >
            <Notes room={room} command={command} mascot={state.mascot} />
          </aside>
        )}
      </div>
    </div>
  );
}
