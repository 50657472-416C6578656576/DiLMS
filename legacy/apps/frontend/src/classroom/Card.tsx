import { PreviousVersions } from "./PreviousVersions";
import { Downloads } from "./HomeworkFiles";
import { SaveForLater } from "../bookmarks";
import { Extension } from "../adaptive";
import { LibraryButton } from "../library";
import { VoiceAnswer } from "./VoiceAnswer";
import { Selection } from "./Exercises";
import { formatted, hasQuestions, hasSelection } from "./formats";
import { LessonTable, ListeningPlayer } from "./FormatMaterial";
import { LessonText } from "./LessonText";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  Check,
  Eye,
  EyeOff,
  ExternalLink,
  FileText,
  Home,
  Lightbulb,
  LockKeyhole,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { editable, Answer, Choices, Attempts, type DraftProps } from "./Answer";
import {
  ErrorBox,
  dueLabel,
  linked,
  isExercise,
  kinds,
  statusText,
  useOperation,
} from "./common";
import { BlockEditor } from "./BlockEditor";
import { BlockNavigation, blockAnchor } from "./BlockNavigation";
import {
  Assign,
  Deadline,
  Feedback,
  feedbackDraft,
  type FeedbackDraft,
} from "./Homework";
import { useUnsavedChanges } from "../navigation";
import type { Block, Room } from "../types";
function Material({ block: b }: { block: Block }) {
  if (b.kind === "link" && linked(b.url)) {
    return (
      <div className="cr-stack cr-close-stack">
        <a
          className="cr-row"
          href={b.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink size={17} />
          {b.prompt}
        </a>
        <span className="cr-muted">{b.url}</span>
      </div>
    );
  }
  if (b.kind === "file") {
    const pdf = /\.pdf$/i.test(b.filename);
    return (
      <div className="cr-stack">
        {b.prompt !== b.filename && <p className="cr-copy">{b.prompt}</p>}
        {!pdf && (
          <img
            className="cr-media"
            loading="lazy"
            src={b.file}
            alt={b.prompt}
          />
        )}
        <a
          className="cr-row"
          href={b.file}
          target="_blank"
          rel="noopener noreferrer"
        >
          <FileText size={17} />
          {pdf ? "Скачать PDF" : "Открыть изображение"} · {b.filename}
        </a>
      </div>
    );
  }
  if (b.kind === "table")
    return <LessonTable prompt={b.prompt} choices={b.choices} />;
  if (!isExercise(b.kind)) return <LessonText text={b.prompt} />;
  return (
    <div
      className={
        "cr-copy " + (b.prompt.length < 220 ? "cr-phrase" : "cr-long-text")
      }
    >
      {b.prompt.split(/_{3,}/).map((text, index) => (
        <Fragment key={index}>
          {index > 0 && <span className="cr-blank" aria-label="пропуск" />}
          {text}
        </Fragment>
      ))}
    </div>
  );
}
type CardProps = Required<DraftProps> & {
  recoverAudio: (audio: Blob) => void;
  room: Room;
  onCorrect?: () => void;
  teacher: boolean;
  preview: boolean;
  zone: string;
  ids: number[];
  position: number;
  home: boolean;
  published: boolean;
};

function LostAnswer({
  text,
  close,
  teacher,
}: {
  text: string;
  close: () => void;
  teacher: boolean;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [message, setMessage] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setMessage(teacher ? "Комментарий скопирован" : "Ответ скопирован");
    } catch {
      field.current?.focus();
      field.current?.select();
      setMessage("Текст выделен. Скопируйте его через меню устройства.");
    }
  }
  return (
    <div role="alert" className="cr-alert cr-stack">
      <strong>Задание скрыто или изменено</strong>
      <p>
        {teacher
          ? "Комментарий к попытке не сохранился."
          : "Ваш ответ не сохранился."}{" "}
        Скопируйте его перед выходом из урока.
      </p>
      <textarea
        aria-label={
          teacher ? "Несохранённый комментарий" : "Несохранённый ответ"
        }
        ref={field}
        readOnly
        rows={3}
        value={text}
      />
      <div className="cr-row">
        <button type="button" className="cr-button" onClick={copy}>
          {teacher ? "Скопировать комментарий к попытке" : "Скопировать ответ"}
        </button>
        <button type="button" className="cr-button cr-quiet" onClick={close}>
          Закрыть предупреждение
        </button>
      </div>
      {message && <small role="status">{message}</small>}
    </div>
  );
}

function LostRecording({ audio, close }: { audio: Blob; close: () => void }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const local = URL.createObjectURL(audio);
    setUrl(local);
    return () => URL.revokeObjectURL(local);
  }, [audio]);
  return (
    <div role="alert" className="cr-alert cr-stack">
      <strong>Задание изменилось. Ваша запись осталась в этой вкладке.</strong>
      <p>
        Сохраните файл, чтобы прикрепить его к новому заданию. Автоматически
        запись не отправляется.
      </p>
      <div className="cr-row">
        {url && (
          <a className="cr-button" href={url} download="my-answer.wav">
            Скачать черновик
          </a>
        )}
        <button type="button" className="cr-button cr-quiet" onClick={close}>
          Удалить черновик
        </button>
      </div>
    </div>
  );
}

type ListProps = Omit<
  CardProps,
  "block" | "recover" | "recoverAudio" | "recoverFiles" | "ids" | "position"
> & {
  blocks: Block[];
};

export function Cards({ blocks, ...props }: ListProps) {
  const ids = blocks.map((b) => b.id);
  const [lost, setLost] = useState<string[]>([]);
  const active = useRef(false);
  const [unsubmitted, setUnsubmitted] = useState<string[]>([]);
  const recoverFiles = useCallback((files: string[]) => {
    if (active.current) setUnsubmitted((current) => [...current, ...files]);
  }, []);
  const [recordings, setRecordings] = useState<Blob[]>([]);
  useUnsavedChanges(lost.length > 0 || recordings.length > 0);
  const recoverAudio = useCallback((audio: Blob) => {
    if (active.current)
      setRecordings((current) =>
        current.includes(audio) ? current : [...current, audio],
      );
  }, []);
  // Layout cleanup runs before individual answer cleanups on exit or access loss.
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const recover = useCallback((text: string) => {
    if (active.current)
      setLost((prev) => (prev.includes(text) ? prev : [...prev, text]));
  }, []);
  return (
    <>
      {unsubmitted.length > 0 && (
        <div className="cr-alert cr-stack" role="alert">
          <strong>Задание изменилось. Файлы остались на устройстве.</strong>
          <p className="cr-copy">{unsubmitted.join(" · ")}</p>
          <p>
            Проверьте последнюю попытку. При необходимости выберите файлы
            заново.
          </p>
          <button
            type="button"
            className="cr-button"
            onClick={() => setUnsubmitted([])}
          >
            Понятно
          </button>
        </div>
      )}
      {recordings.map((audio, index) => (
        <LostRecording
          key={index}
          audio={audio}
          close={() =>
            setRecordings((current) => current.filter((clip) => clip !== audio))
          }
        />
      ))}
      {lost.map((text) => (
        <LostAnswer
          teacher={props.teacher}
          key={text}
          text={text}
          close={() => setLost((prev) => prev.filter((v) => v !== text))}
        />
      ))}
      {blocks.length > 1 && <BlockNavigation blocks={blocks} />}
      {blocks.map((b, i) => (
        <section
          key={props.teacher ? (b.history?.at(-1)?.id ?? b.id) : b.id}
          className="cr-block"
          id={blockAnchor(b.id)}
          aria-label={kinds[b.kind] + " " + (i + 1)}
          tabIndex={-1}
        >
          <CardSlot
            block={b}
            ids={ids}
            position={i}
            recover={recover}
            recoverFiles={recoverFiles}
            recoverAudio={recoverAudio}
            {...props}
          />
        </section>
      ))}
    </>
  );
}

// Retain the teacher's editor when another tab revises this exercise.
// Feedback remains tied to the original attempt across revisions.
function CardSlot(props: CardProps) {
  const [editor, setEditor] = useState<"edit" | "revise" | null>(null);
  const [draft, setDraft] = useState<FeedbackDraft | null>(null);
  const editing = props.teacher && editor !== null;
  return (
    <>
      {editing && (
        <BlockEditor
          block={props.block}
          command={props.command}
          revise={editor === "revise"}
          close={() => setEditor(null)}
        />
      )}
      <div hidden={editing}>
        <Card
          key={props.block.id}
          {...props}
          edit={setEditor}
          draft={draft}
          setDraft={setDraft}
        />
      </div>
    </>
  );
}

function Card({
  draft,
  setDraft,
  edit,
  block: b,
  room,
  onCorrect,
  command,
  load,
  recover,
  recoverFiles,
  recoverAudio,
  teacher,
  preview,
  zone,
  ids,
  position,
  home,
  published,
}: CardProps & {
  draft: FeedbackDraft | null;
  setDraft: (value: FeedbackDraft | null) => void;
  edit: (mode: "edit" | "revise") => void;
}) {
  // Both roles receive the same attempt through POST, WebSocket refresh and polling.
  // Treat existing history as the baseline, including when a hidden block reappears.
  const latest = b.attempts.at(-1);
  const latestFiles =
    latest?.homework === b.homework ? latest.attachments : undefined;
  const attemptId = latest?.id ?? 0;
  const seen = useRef(attemptId);
  const correct =
    latest?.correct === true &&
    latest.homework === b.homework &&
    b.status === "correct";
  useEffect(() => {
    if (attemptId <= seen.current) return;
    seen.current = attemptId;
    if (correct && b.visible && !document.hidden) onCorrect?.();
  }, [attemptId, correct, b.visible, onCorrect]);
  const { busy, run, error } = useOperation();
  const [panel, setPanel] = useState<"delete" | "assign" | null>(null);
  const feedback =
    draft ?? (b.status === "submitted" ? feedbackDraft(b) : null);
  const [editingDue, setEditingDue] = useState(false);
  const allowEdit =
    !b.homework && !b.version && !b.hint_shown && !b.attempts.length;
  const exercise = isExercise(b.kind);
  const primary = room.blocks.find((block) => block.priority)?.id ?? null;
  const reviewable = ["submitted", "correct", "incorrect", "accepted"].includes(
    b.status,
  );
  const selected = teacher || preview;
  const close = () => setPanel(null);
  function move(step: number) {
    const next = ids.slice();
    next.splice(position, 1);
    next.splice(position + step, 0, b.id);
    void run(() => command("reorder", { ids: next }));
  }
  return (
    <div className={"cr-panel cr-stack " + (!b.visible ? "cr-hidden" : "")}>
      <div className="cr-between">
        <div className="cr-row">
          <span className="cr-overline">
            {!home && String(position + 1).padStart(2, "0") + " · "}
            {kinds[b.kind]}
            {teacher && !!b.minutes && <> · {b.minutes} мин</>}
          </span>
          {b.priority && <span className="cr-pill">Главное</span>}
          {b.skill && <span className="cr-muted">{b.skill}</span>}
          {b.homework && !home && (
            <span className="cr-pill cr-grey">
              <Home size={13} />
              На дом
            </span>
          )}
          {b.homework && b.due && (
            <span className="cr-muted">До {dueLabel(b.due)}</span>
          )}
          {!b.visible && (
            <span className="cr-pill cr-yellow">
              <EyeOff size={13} />
              Скрыт
            </span>
          )}
        </div>
        {!teacher && !preview && (
          <SaveForLater
            studentId={room.lesson.student}
            blockId={b.id}
            prompt={b.prompt}
            formatted={b.kind === "text"}
          />
        )}
        {teacher && !home && (
          <div className="cr-row">
            {ids.length > 1 && (
              <>
                <button
                  className="cr-button cr-icon"
                  aria-label="Переместить выше"
                  disabled={busy || !position}
                  onClick={() => move(-1)}
                >
                  <ArrowUp size={16} />
                </button>
                <button
                  className="cr-button cr-icon"
                  aria-label="Переместить ниже"
                  disabled={busy || position === ids.length - 1}
                  onClick={() => move(1)}
                >
                  <ArrowDown size={16} />
                </button>
              </>
            )}
            {b.kind !== "file" &&
              b.kind !== "link" &&
              b.kind !== "listening" && (
                <LibraryButton
                  room={room}
                  blockId={b.id}
                  onApplied={() => void load()}
                />
              )}
            {!allowEdit && exercise && (
              <button
                className="cr-button"
                type="button"
                onClick={() => edit("revise")}
                disabled={busy}
              >
                <Pencil size={15} /> Исправить задание
              </button>
            )}
            {allowEdit && (
              <>
                <button
                  className="cr-button cr-icon"
                  aria-label="Редактировать блок"
                  onClick={() => edit("edit")}
                  disabled={busy}
                >
                  <Pencil size={15} />
                </button>
                <button
                  className="cr-button cr-icon"
                  aria-label="Удалить блок"
                  onClick={() => setPanel("delete")}
                  disabled={busy}
                >
                  <Trash2 size={15} />
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {panel === "delete" && (
        <div className="cr-alert cr-danger cr-between">
          Удалить блок?
          <div className="cr-row">
            <button
              className="cr-button cr-danger"
              disabled={busy}
              onClick={() => void run(() => command("delete", { id: b.id }))}
            >
              Удалить
            </button>
            <button className="cr-button" disabled={busy} onClick={close}>
              Отмена
            </button>
          </div>
        </div>
      )}
      <Material block={b} />
      {b.kind === "listening" && <ListeningPlayer file={b.file} />}
      <Downloads files={b.attachments} title="Файлы к заданию" />
      {!!b.history?.length && (
        <PreviousVersions history={b.history} zone={zone} />
      )}
      {exercise && (
        <>
          {selected ? (
            <>
              {hasSelection(b.kind) && <Selection block={b} value={b.value} />}
              {b.kind === "choice" && <Choices block={b} value={b.value} />}
              {b.value ? (
                !hasQuestions(b.kind) && (
                  <div className="cr-alert">
                    <div className="cr-muted">
                      {b.homework
                        ? "Последний отправленный ответ"
                        : "Ответ на уроке"}
                    </div>
                    <p className="cr-copy">{formatted(b.kind, b.value)}</p>
                  </div>
                )
              ) : latestFiles?.length ? null : (
                <span className="cr-muted">
                  {b.homework ? "Ответ ещё не отправлен" : "Пока нет ответа"}
                </span>
              )}
              {b.hint_shown && b.hint && (
                <p className="cr-hint cr-copy">
                  <b>Подсказка. </b>
                  {b.hint}
                </p>
              )}
            </>
          ) : b.kind === "voice" ? (
            <VoiceAnswer
              block={b}
              minutes={room.voice_minutes}
              command={command}
              recoverAudio={recoverAudio}
            />
          ) : (
            <Answer
              block={b}
              command={command}
              load={load}
              recover={recover}
              recoverFiles={recoverFiles}
            />
          )}
          <Downloads files={latestFiles} title="Файлы последней попытки" />
          {b.kind === "voice" &&
            latest?.audio &&
            latest.homework === b.homework && (
              <audio
                controls
                preload="none"
                src={latest.audio}
                aria-label="Прослушать ответ"
              />
            )}
          {b.status !== "draft" && (
            <div className="cr-row" role="status">
              <span
                className={
                  "cr-pill " +
                  (b.status === "incorrect" || b.status === "returned"
                    ? "cr-yellow"
                    : "")
                }
              >
                {b.status === "accepted" || b.status === "correct" ? (
                  <Check size={14} />
                ) : null}
                {b.status === "incorrect" && teacher
                  ? "Есть ошибка"
                  : statusText[b.status]}
              </span>
              {b.attempts.some(
                (a) => a.homework === b.homework && a.assisted,
              ) && <span className="cr-muted">Были попытки с подсказкой</span>}
            </div>
          )}
          {b.class_answer && (
            <details>
              <summary>Исходный ответ на уроке</summary>
              <p className="cr-copy">
                {formatted(b.kind, b.class_answer, b.choices)}
              </p>
            </details>
          )}
          {b.status !== "draft" && b.comment && (
            <div className="cr-alert cr-copy">
              <strong>Комментарий преподавателя</strong>
              <p>{b.comment}</p>
            </div>
          )}
          <Attempts
            recover={recover}
            block={b}
            zone={zone}
            onComment={teacher ? (data) => command("comment", data) : undefined}
          />
          {
            <Extension
              block={b}
              teacher={teacher}
              room={room}
              load={load}
              zone={zone}
              preview={preview}
              recover={recover}
            />
          }
          {teacher && (
            <>
              {(!!b.accepted?.length || b.hint) && (
                <div className="cr-key cr-stack cr-close-stack">
                  <div className="cr-row cr-overline">
                    <LockKeyhole size={13} />
                    Только мне
                  </div>
                  {!!b.accepted?.length && (
                    <p className="cr-copy">
                      <b>Ключ · </b>
                      {hasQuestions(b.kind)
                        ? formatted(
                            b.kind,
                            JSON.stringify(b.accepted),
                            b.choices,
                          )
                        : b.accepted.join(
                            b.kind === "order"
                              ? " "
                              : b.kind === "multi"
                                ? " · "
                                : " / ",
                          )}
                    </p>
                  )}
                  {!!b.hint && !b.hint_shown && (
                    <p className="cr-copy">
                      <b>Подсказка · </b>
                      {b.hint}
                    </p>
                  )}
                </div>
              )}
              {feedback !== null && (
                <Feedback
                  key={feedback.id + "/" + feedback.version}
                  block={b}
                  command={command}
                  draft={feedback}
                  onEdit={setDraft}
                  close={() => setDraft(null)}
                />
              )}
            </>
          )}
        </>
      )}
      {teacher && (
        <>
          <hr className="cr-divider" />
          <div className="cr-row">
            {!b.homework && panel !== "assign" && (
              <button
                disabled={busy}
                className={"cr-button " + (b.visible ? "" : "cr-primary")}
                onClick={() =>
                  void run(() =>
                    command("reveal", { id: b.id, visible: !b.visible }),
                  )
                }
              >
                {b.visible ? (
                  <>
                    <EyeOff size={15} />
                    Скрыть
                  </>
                ) : (
                  <>
                    <Eye size={15} />
                    Открыть ученику
                  </>
                )}
              </button>
            )}
            {exercise && (
              <>
                {published &&
                  b.visible &&
                  b.has_hint &&
                  !b.hint_shown &&
                  editable(b) && (
                    <button
                      disabled={busy}
                      className="cr-button"
                      onClick={() =>
                        void run(() => command("hint", { id: b.id }))
                      }
                    >
                      <Lightbulb size={15} />
                      Дать подсказку
                    </button>
                  )}
                {!b.homework &&
                  (published || b.visible) &&
                  panel !== "assign" && (
                    <button
                      className="cr-button cr-primary"
                      disabled={busy}
                      onClick={() => setPanel("assign")}
                    >
                      <Home size={15} />
                      Дать на дом
                    </button>
                  )}
                {b.homework && (
                  <button
                    type="button"
                    className="cr-button cr-quiet"
                    aria-pressed={!!b.priority}
                    disabled={busy}
                    onClick={() =>
                      void run(() =>
                        command("priority", {
                          id: b.id,
                          priority: !b.priority,
                          previous_priority: primary,
                        }),
                      )
                    }
                  >
                    {b.priority
                      ? "Снять приоритет"
                      : primary
                        ? "Сделать главным вместо другого"
                        : "Сделать главным"}
                  </button>
                )}
                {b.homework && !editingDue && (
                  <button
                    className="cr-button"
                    disabled={busy}
                    onClick={() => setEditingDue(true)}
                  >
                    <CalendarDays size={15} />
                    Изменить срок
                  </button>
                )}
                {reviewable && feedback === null && (
                  <button
                    className="cr-button"
                    onClick={() => setDraft(feedbackDraft(b))}
                  >
                    <Pencil size={15} />
                    Обратная связь
                  </button>
                )}
                <button
                  className="cr-button cr-quiet"
                  aria-pressed={b.review}
                  disabled={busy}
                  onClick={() =>
                    void run(() =>
                      command("review", { id: b.id, review: !b.review }),
                    )
                  }
                >
                  {b.review ? (
                    <>
                      <Check size={16} />В разминке
                    </>
                  ) : (
                    <>
                      <Plus size={16} />В разминку
                    </>
                  )}
                </button>
              </>
            )}
          </div>
          {panel === "assign" && !b.homework && (
            <Assign
              block={b}
              published={published}
              command={command}
              close={close}
              primary={primary}
            />
          )}
          {b.homework && editingDue && (
            <Deadline
              block={b}
              command={command}
              close={() => setEditingDue(false)}
            />
          )}
          {b.homework && !published && (
            <p className="cr-alert">
              Домашка станет доступна, когда урок будет опубликован.
            </p>
          )}
          <ErrorBox message={error} />
        </>
      )}
    </div>
  );
}
