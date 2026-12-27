import { useConfirmChange } from "./ClassConfirm";
import "./classroom/materials.css";
import { Timer } from "./timing";
import { Warmup } from "./mistakes";
import { LibraryButton } from "./library";
import { blockAnchor } from "./classroom/BlockNavigation";
import { lazy, Suspense, useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  BookMarked,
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
import type { Room, State } from "./types";
import {
  Modal,
  StudentName,
  useStudio,
  range,
  lessonStatuses,
  zoneLabel,
} from "./studio";
import { useUnsavedChanges } from "./navigation";
import { Missing } from "./Pages";
import { VirtualClass } from "./VirtualClass";
import { useRoom } from "./classroom/useRoom";
import { linked, ErrorBox } from "./classroom/common";
import { Notes } from "./classroom/Notes";
import { BlockEditor } from "./classroom/BlockEditor";
import { Cards } from "./classroom/Card";
import "./classroom.css";

const Vocabulary = lazy(() => import("./vocabulary"));

type Props = {
  state: State;
  lessonId: number;
  homeworkId?: number;
  focusBlockId?: number;
  preview: boolean;
  onRefresh: () => Promise<void>;
  onCorrect?: () => void;
};
// Keep an open draft mounted when the dashboard drops a withdrawn assignment.
// Only the room API can supply current lesson data, including its visibility.
export default function Classroom(
  props: Omit<Props, "lessonId"> & { lessonId?: number },
) {
  const [initialLesson] = useState(props.lessonId);
  const lessonId = props.lessonId ?? initialLesson;
  if (!lessonId) return <Missing />;
  return <LessonRoom {...props} lessonId={lessonId} />;
}

function LessonRoom({
  state,
  lessonId,
  homeworkId,
  focusBlockId,
  preview,
  onRefresh,
  onCorrect,
}: Props) {
  const { room, error, offline, connected, command, load, sync } = useRoom(
    lessonId,
    preview,
    onRefresh,
  );
  const [dictionaryFor, showDictionary] = useState<number>();
  const [dirty, setDirty] = useState(false);
  useUnsavedChanges(dirty);
  const confirmChange = useConfirmChange();
  async function closeDictionary() {
    if (
      dirty &&
      !(await confirmChange(
        "В словаре остались изменения. Закрыть без сохранения?",
      ))
    )
      return;
    showDictionary(undefined);
    setDirty(false);
  }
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
  const matches = (id: number, block: Room["blocks"][number]) =>
    block.id === id || block.history?.some((old) => old.id === id);
  const blocks =
    room?.blocks.filter(
      (b) => !home || (b.homework && matches(homeworkId, b)),
    ) ?? [];
  const target = focusBlockId && blocks.find((b) => matches(focusBlockId, b));
  const jumped = useRef(false);
  useEffect(() => {
    if (!target || jumped.current) return;
    const frame = requestAnimationFrame(() => {
      const element = document.getElementById(blockAnchor(target.id));
      if (element && !jumped.current) {
        element.focus({ preventScroll: true });
        element.scrollIntoView({ block: "start" });
        jumped.current = true;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);
  const current =
    room?.lesson.student === dictionaryFor ? room?.lesson : undefined;
  const dictionary =
    dictionaryFor !== undefined &&
    createPortal(
      <Modal title="Словарь" onClose={closeDictionary}>
        <Suspense
          fallback={
            <p role="status" className="ui-form">
              Загружаем словарь…
            </p>
          }
        >
          <Vocabulary
            compact
            studentId={dictionaryFor}
            archived={
              state.students.find((s) => s.id === dictionaryFor)?.archived
            }
            teacher={teacher}
            lessonId={lessonId}
            lesson={current ?? null}
            lessons={[
              ...(current ? [current] : []),
              ...state.lessons.filter(
                (other) =>
                  other.student === dictionaryFor && other.id !== lessonId,
              ),
            ]}
            onCurrentLesson={home ? undefined : closeDictionary}
            onDirtyChange={setDirty}
            onRequestsChange={onRefresh}
            onLessonRefresh={() => void load()}
          />
        </Suspense>
      </Modal>,
      document.body,
    );
  if (!room)
    return (
      <div className="classroom cr-loading">
        {dictionary}
        {error ? (
          <div className="cr-stack">
            <ErrorBox message={error} />
            <div className="cr-row">
              <a className="cr-button" href={back}>
                Назад
              </a>
              {focusBlockId && !teacher && !preview && (
                <a className="cr-button" href="#bookmarks">
                  На потом
                </a>
              )}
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
  const planned = blocks.reduce(
    (sum, b) => sum + (b.homework ? 0 : (b.minutes ?? 0)),
    0,
  );
  const remaining = lesson.duration - planned;
  const unknown = blocks.filter((b) => !b.homework && !b.minutes).length;
  const scheduled = state.lessons.find(
    (l) => l.id === lesson.id && l.start === lesson.start,
  );
  const pupilName = student ? (
    <StudentName student={student} at={scheduled ?? lesson} />
  ) : (
    room.student
  );
  return (
    <div className={"classroom " + (!teacher || home ? "cr-reading" : "")}>
      {dictionary}
      <div className="cr-between">
        {preview ? (
          <span className="cr-pill">
            <Eye size={15} />
            Предпросмотр ученика
          </span>
        ) : (
          <a className="cr-muted cr-row" href={back}>
            <ArrowLeft size={16} />
            {home ? "К работам" : teacher ? pupilName : "Все уроки"}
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
              Домашняя работа{teacher && <> · {pupilName}</>}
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
          {!preview && student && !student.archived && (
            <button
              type="button"
              className="cr-button"
              aria-haspopup="dialog"
              onClick={() => showDictionary(lesson.student)}
            >
              <BookMarked size={16} />
              Словарь
              {teacher && !!student.phrase_requests && (
                <span aria-label="Вопросы без ответа">
                  · {student.phrase_requests}
                </span>
              )}
            </button>
          )}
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
              <Video size={16} />
              Внешний звонок
              <ExternalLink size={14} />
            </a>
          )}
        </div>
      </div>
      {!home && !preview && (
        <VirtualClass
          key={lesson.id}
          room={room}
          teacher={teacher}
          load={load}
          sync={sync}
        />
      )}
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
          {teacher && !home && (
            <div className="cr-between">
              {blocks.length > 0 && (
                <div className={"cr-plan" + (remaining < 0 ? " is-over" : "")}>
                  <span className="cr-muted">
                    План · {planned} из {lesson.duration} мин
                    {remaining < 0
                      ? " · превышение на " + -remaining + " мин"
                      : remaining > 0
                        ? " · в запасе " + remaining + " мин"
                        : " · ровно по плану"}
                    {unknown > 0 ? " · без оценки " + unknown : ""}
                  </span>
                  <progress
                    max={lesson.duration}
                    value={Math.min(planned, lesson.duration)}
                    aria-label="Запланированное время"
                  />
                </div>
              )}
              <LibraryButton room={room} onApplied={() => void load()} />
            </div>
          )}
          {teacher && !home && <Warmup room={room} load={load} />}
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
            <BlockEditor
              materialId={room.material_id}
              command={command}
              close={() => setAdding(false)}
            />
          )}
          {focusBlockId && !target && (
            <p className="cr-alert" role="status">
              В этом уроке блока больше нет. Если тему перенесли, откройте
              задание через{" "}
              <a
                className="ui-link"
                href={teacher ? "#bookmarks/" + lesson.student : "#bookmarks"}
              >
                «На потом»
              </a>
              .
            </p>
          )}
          {home && blocks.length > 0 && blocks[0].id !== homeworkId && (
            <p className="cr-alert" role="status">
              Открыта исправленная версия задания. Прежние ответы сохранились в
              истории ниже.
            </p>
          )}
          <Cards
            room={room}
            blocks={blocks}
            onCorrect={onCorrect}
            teacher={teacher}
            preview={preview}
            zone={zone}
            command={command}
            load={load}
            home={home}
            published={lesson.published}
          />
          {home && !teacher && blocks.length > 0 && (
            <div className="cr-row">
              <a className="cr-button" href="#work">
                Вернуться к остальным работам
              </a>
            </div>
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
        </div>
        {teacher && !home && (
          <aside
            id="lesson-notes"
            className={notesOpen ? "cr-notes-open" : ""}
            aria-label="Записи к уроку"
          >
            <Timer room={room} />
            <Notes room={room} command={command} />
          </aside>
        )}
      </div>
    </div>
  );
}
