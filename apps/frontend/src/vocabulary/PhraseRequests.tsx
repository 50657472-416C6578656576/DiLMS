import { useLayoutEffect, useRef, useState } from "react";
import {
  BookOpen,
  BookPlus,
  ChevronDown,
  MessageCircleQuestionMark,
} from "lucide-react";
import { ApiError, requestId } from "../api";
import { Message, useSubmit } from "../studio";
import type { Lesson } from "../types";
import type { PhraseRequest, useVocabulary } from "./useVocabulary";
import Pronounce from "./Pronounce";
import "./phrase-requests.css";

type LessonVersion = Pick<Lesson, "id" | "title" | "revision">;
type Answer = {
  term: string;
  target: Pick<
    PhraseRequest,
    "lesson_id" | "lesson_revision" | "visible_to_student"
  >;
};
type Actions = Pick<ReturnType<typeof useVocabulary>, "busy" | "save"> & {
  teacher: boolean;
  archived: boolean;
  onRequestsChange?: () => void;
};
type Props = Actions & {
  requests?: PhraseRequest[];
  lessons: Map<number, Lesson>;
  inLesson: boolean;
  current?: LessonVersion;
  onLessonRefresh?: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onResolved: () => void;
};

function Question({
  item,
  lesson,
  teacher,
  archived,
  answer,
  update,
  busy,
  save,
  onRequestsChange,
  onResolved,
}: Actions & {
  item: PhraseRequest;
  lesson?: Lesson;
  answer?: Answer;
  update: (value?: Answer) => void;
  onResolved: () => void;
}) {
  const { lesson_id, lesson_revision, visible_to_student } = item;
  const current = { lesson_id, lesson_revision, visible_to_student };
  const stale =
    answer &&
    (answer.target.lesson_id !== lesson_id ||
      answer.target.lesson_revision !== lesson_revision ||
      answer.target.visible_to_student !== visible_to_student);
  const ready =
    !archived && !busy && !stale && (!teacher || !!answer?.term.trim());
  const form = useSubmit(async () => {
    if (!ready) return;
    if (teacher) {
      if (!answer) return;
      await save("resolve", {
        id: item.id,
        term: answer.term.trim(),
        ...(answer.target.lesson_id !== null && answer.target),
      });
      update();
      onResolved();
    } else {
      await save("withdraw", { id: item.id });
    }
    onRequestsChange?.();
  });
  return (
    <li aria-label={item.phrase}>
      <div>
        <strong>{item.phrase}</strong>
        <div className="voc-meta">
          <span>
            {item.lesson_id !== null && <BookOpen aria-hidden />}
            {item.lesson_id === null
              ? "Вне уроков"
              : lesson?.revision === lesson_revision
                ? lesson.title
                : `Урок №${item.lesson_id}`}
          </span>
          {teacher && !visible_to_student && (
            <span className="voc-private">
              Ответ будет виден после публикации
            </span>
          )}
        </div>
      </div>
      {(!archived || answer) && (
        <form
          className="ui-form voc-request-answer"
          onSubmit={form.submit}
          autoComplete="off"
        >
          <div className="ui-row">
            {teacher && (
              <input
                lang="en"
                aria-label="По-английски"
                placeholder="По-английски"
                required
                maxLength={160}
                disabled={!!busy}
                readOnly={archived}
                value={answer?.term ?? ""}
                onChange={(e) => {
                  form.clearError();
                  const term = e.target.value;
                  update(
                    term
                      ? { term, target: answer?.target ?? current }
                      : undefined,
                  );
                }}
              />
            )}
            {teacher && answer && <Pronounce term={answer.term} />}
            {!archived && (
              <button
                type="submit"
                className={teacher ? "ui-btn" : "ui-link"}
                disabled={!ready}
              >
                {teacher && <BookPlus aria-hidden />}
                {teacher ? "Добавить в словарь" : "Забрать вопрос"}
              </button>
            )}
          </div>
          {stale && !archived ? (
            <div className="voc-conflict" role="alert">
              <p>
                Урок изменился.{" "}
                {visible_to_student
                  ? "Ученик увидит ответ сразу после сохранения."
                  : "Ученик увидит ответ только после публикации урока."}
              </p>
              <button
                type="button"
                className="ui-link"
                disabled={!!busy}
                onClick={() => {
                  update({ term: answer.term, target: current });
                  form.clearError();
                }}
              >
                Подтвердить изменения
              </button>
            </div>
          ) : (
            <Message error={form.error} />
          )}
        </form>
      )}
    </li>
  );
}

export default function PhraseRequests({
  requests,
  lessons,
  inLesson,
  current,
  onLessonRefresh,
  onDirtyChange,
  onResolved,
  ...actions
}: Props) {
  const { teacher, archived, save, busy, onRequestsChange } = actions;
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [phrase, setPhrase] = useState("");
  const submission = useRef("");
  // Capture the lesson on the first keystroke. A refresh must not retarget a draft.
  const [target, setTarget] = useState<LessonVersion | null>();
  const [answers, setAnswers] = useState<Record<number, Answer>>({});
  const dirty = Boolean(phrase || Object.keys(answers).length);
  useLayoutEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const changed =
    inLesson &&
    target !== null &&
    (!current ||
      (!!phrase &&
        (target?.id !== current.id || target.revision !== current.revision)));
  const ready =
    !teacher && !archived && !!requests && !busy && !changed && !!phrase.trim();
  const ask = useSubmit(async () => {
    if (!ready) return;
    submission.current ||= requestId();
    try {
      await save("ask", {
        request_id: submission.current,
        phrase: phrase.trim(),
        lesson_id: target?.id ?? null,
        lesson_revision: target?.revision,
      });
    } catch (e) {
      if (target && e instanceof ApiError && [404, 409].includes(e.status))
        onLessonRefresh?.();
      throw e;
    }
    submission.current = "";
    setPhrase("");
    setTarget(undefined);
    setOpen(false);
    requestAnimationFrame(() =>
      trigger.current?.focus({ preventScroll: true }),
    );
    onRequestsChange?.();
  });

  function updateAnswer(id: number, value?: Answer) {
    setAnswers((old) => {
      const next = { ...old };
      if (value) next[id] = value;
      else delete next[id];
      return next;
    });
  }
  // An answer may be in progress when another tab resolves or withdraws its question.
  const removed = Object.keys(answers)
    .map(Number)
    .filter((id) => !requests?.some((q) => q.id === id));
  const count = requests?.length ?? 0;
  if ((teacher || archived) && !count && !dirty) return null;
  return (
    <section className="voc-requests" aria-label="Вопросы о переводе">
      <div className="ui-between">
        {teacher ? (
          <h2 className="ui-row">
            <MessageCircleQuestionMark aria-hidden /> Как это сказать?
          </h2>
        ) : (
          <button
            ref={trigger}
            type="button"
            className="ui-link voc-ask-trigger"
            aria-expanded={open}
            disabled={busy === "ask"}
            onClick={() => setOpen(!open)}
          >
            <MessageCircleQuestionMark aria-hidden /> Как это сказать?
            <ChevronDown aria-hidden />
          </button>
        )}
        {count > 0 && (
          <span className="ui-detail" role="status">
            Ждут ответа · {count}
          </span>
        )}
        {!open && phrase && <span className="ui-detail">Черновик вопроса</span>}
      </div>
      {open && !teacher && (
        <form
          className="ui-form voc-ask"
          onSubmit={ask.submit}
          autoComplete="off"
        >
          <label>
            Фраза по-русски
            <textarea
              autoFocus
              required
              rows={2}
              maxLength={500}
              readOnly={archived}
              disabled={!!busy}
              placeholder="Например, «Давай перенесём встречу на завтра»"
              value={phrase}
              onChange={(e) => {
                const value = e.target.value;
                submission.current = "";
                if (!value) setTarget(undefined);
                else if (!phrase && target === undefined) setTarget(current);
                ask.clearError();
                setPhrase(value);
              }}
            />
          </label>
          <small>Ответ преподавателя появится в словаре.</small>
          {changed && !archived ? (
            <div className="voc-conflict" role="alert">
              <p>
                {current
                  ? `Урок изменился. Связать вопрос с уроком «${current.title}»?`
                  : "Урок стал недоступен. Можно задать вопрос без привязки к уроку."}
              </p>
              <button
                type="button"
                className="ui-link"
                disabled={!!busy}
                onClick={() => {
                  submission.current = "";
                  setTarget(current ?? null);
                  ask.clearError();
                }}
              >
                {current ? "Использовать текущий урок" : "Продолжить без урока"}
              </button>
            </div>
          ) : (
            <Message error={ask.error} />
          )}
          <div className="ui-between">
            <small>
              {target !== null && current ? current.title : "Вне уроков"}
            </small>
            <button type="submit" className="ui-btn" disabled={!ready}>
              {busy === "ask" ? "Отправляем…" : "Спросить преподавателя"}
            </button>
          </div>
        </form>
      )}
      {count > 0 && (
        <ul className="voc-request-list">
          {requests?.map((q) => (
            <Question
              key={q.id}
              item={q}
              {...actions}
              lesson={
                q.lesson_id === null ? undefined : lessons.get(q.lesson_id)
              }
              answer={answers[q.id]}
              update={(value) => updateAnswer(q.id, value)}
              onResolved={onResolved}
            />
          ))}
        </ul>
      )}
      {removed.map((id) => (
        <div key={id} className="voc-conflict ui-form">
          <p role="alert">
            Вопрос закрыт или недоступен. Скопируйте свой ответ перед закрытием.
          </p>
          <input
            aria-label="Несохранённый ответ"
            lang="en"
            readOnly
            value={answers[id].term}
            onFocus={(event) => event.target.select()}
          />
          <button
            className="ui-link"
            type="button"
            onClick={() => updateAnswer(id)}
          >
            Убрать ответ
          </button>
        </div>
      ))}
    </section>
  );
}
