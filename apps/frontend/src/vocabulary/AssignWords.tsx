import { useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, BookOpenCheck } from "lucide-react";
import { api, requestId } from "../api";
import {
  dateLabel,
  dayKey,
  localTime,
  Message,
  Modal,
  useStudio,
  useSubmit,
} from "../studio";
import type { Lesson } from "../types";
import { prepareWord } from "./training";
import type { Entry } from "./useVocabulary";

type Props = {
  studentId: number;
  entries: Entry[];
  lessons: Lesson[];
  misses: Set<number>;
  busy: boolean;
};
type Exercise = { prompt: string; accepted: string[] };
type Source = "translation" | "definition" | "context";
type Destination = "homework" | "warmup";

export default function AssignWords(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="ui-link"
        disabled={props.busy || !props.entries.length}
        onClick={() => setOpen(true)}
      >
        <BookOpenCheck aria-hidden />
        Составить задания
      </button>
      {open && <Composer {...props} close={() => setOpen(false)} />}
    </>
  );
}

function Composer({
  studentId,
  entries,
  lessons,
  misses,
  close,
}: Props & { close: () => void }) {
  const { state, refresh } = useStudio();
  const zone = state.me.timezone;
  const [target, setTarget] = useState<Destination>("homework");
  const [source, setSource] = useState<Source>("translation");
  const [due, setDue] = useState("");
  const [lesson, setLesson] = useState<Lesson>();
  const [picked, setPicked] = useState(new Map<number, number>());
  const [sent, setSent] = useState<{ lesson_id: number; created: number }>();
  const [request, setRequest] = useState(requestId);
  const [confirm, setConfirm] = useState<Exercise[]>();
  const stage = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    stage.current?.closest("dialog")?.scrollTo(0, 0);
    if (confirm || sent) stage.current?.focus({ preventScroll: true });
  }, [confirm, sent]);
  const homework = target === "homework";
  const eligible = lessons.filter(
    (l) =>
      l.student === studentId &&
      l.status !== "cancelled" &&
      l.status !== "missed" &&
      (homework ? l.published : l.status === "planned"),
  );
  const current = eligible.find((l) => l.id === lesson?.id);
  const words = entries
    .filter((word) => word.visible_to_student)
    .map((word) => {
      const prompt =
        source === "translation" ? word.translation : prepareWord(word)[source];
      return { word, prompt };
    })
    .filter(
      (item) =>
        item.prompt.trim() &&
        (source === "context" || !item.prompt.includes("___")),
    );
  const byId = new Map(words.map((row) => [row.word.id, row]));
  const selected = Array.from(picked).flatMap(([id, revision]) => {
    const row = byId.get(id);
    return row && revision === row.word.revision ? [row] : [];
  });
  const stale =
    selected.length !== picked.size ||
    (lesson &&
      (!current ||
        current.material_id !== lesson.material_id ||
        current.revision !== lesson.revision));
  function pickFirst(weak: boolean) {
    form.clearError();
    setRequest(requestId());
    setPicked(
      new Map(
        words
          .filter(({ word }) => !weak || misses.has(word.id))
          .slice(0, 20)
          .map(({ word }) => [word.id, word.revision]),
      ),
    );
  }
  const form = useSubmit(async () => {
    if (!lesson || !picked.size || stale) return;
    const result = await api<
      { lesson_id: number; created: number } | { preview: Exercise[] }
    >("vocabulary/" + studentId + "/exercises", {
      request_id: request,
      lesson_id: lesson.id,
      material_id: lesson.material_id,
      lesson_revision: lesson.revision,
      target,
      source,
      due: homework ? due : "",
      words: selected.map(({ word: { id, revision } }) => ({ id, revision })),
      confirmed: confirm ?? null,
    });
    if ("preview" in result) {
      setConfirm(result.preview);
      return;
    }
    setSent(result);
    void refresh();
  });
  const title = (l: Lesson) =>
    dateLabel(dayKey(l.start, zone), {
      day: "numeric",
      month: "short",
      year: "numeric",
    }) +
    " · " +
    localTime(l.start, zone) +
    " · " +
    l.title;
  return (
    <Modal
      title="Задания из словаря"
      onClose={() => {
        if (!form.busy) close();
      }}
    >
      <div ref={stage} className="ui-form voc-stage" tabIndex={-1}>
        {sent ? (
          <div className="ui-form" role="status">
            <strong>Добавлено заданий · {sent.created}</strong>
            <p>
              {homework
                ? "Задания появились у ученика в разделе «Мои работы»."
                : "Разминка добавлена в урок. Откройте блоки, когда будете готовы."}
            </p>
            <a className="ui-link" href={"#lesson/" + sent.lesson_id}>
              Перейти к уроку <ArrowRight aria-hidden />
            </a>
          </div>
        ) : (
          <form
            className="ui-form voc-composer"
            onSubmit={form.submit}
            onChange={() => {
              form.clearError();
              setRequest(requestId());
            }}
          >
            {!confirm && (
              <fieldset disabled={form.busy} className="voc-pick-fields">
                <div className="ui-toggle" role="group" aria-label="Назначение">
                  {(["homework", "warmup"] as const).map((value) => (
                    <button
                      type="button"
                      key={value}
                      aria-pressed={target === value}
                      onClick={() => {
                        if (target !== value) {
                          setTarget(value);
                          setLesson(undefined);
                          form.clearError();
                          setRequest(requestId());
                        }
                      }}
                    >
                      {value === "homework" ? "На дом" : "В разминку"}
                    </button>
                  ))}
                </div>
                <label>
                  Урок
                  <select
                    aria-label="Урок"
                    required
                    value={current?.id ?? ""}
                    onChange={(e) =>
                      setLesson(
                        eligible.find((l) => l.id === Number(e.target.value)),
                      )
                    }
                  >
                    <option value="">Выберите урок</option>
                    {eligible.map((l) => (
                      <option key={l.id} value={l.id}>
                        {title(l)}
                      </option>
                    ))}
                  </select>
                </label>
                {!eligible.length && (
                  <p className="ui-sub">
                    {homework
                      ? "Сначала опубликуйте урок этого ученика."
                      : "Сначала запланируйте занятие."}
                  </p>
                )}
                {homework && (
                  <label>
                    Сдать до (необязательно)
                    <input
                      type="date"
                      min="2000-01-01"
                      max="2100-12-31"
                      value={due}
                      onChange={(e) => setDue(e.target.value)}
                    />
                  </label>
                )}
                <label>
                  Как составить вопрос
                  <select
                    aria-label="Вид упражнения"
                    value={source}
                    onChange={(e) => {
                      setSource(e.target.value as Source);
                      setPicked(new Map());
                    }}
                  >
                    <option value="translation">По переводу</option>
                    <option value="definition">
                      По определению на английском
                    </option>
                    <option value="context">Пример с пропуском</option>
                  </select>
                </label>
                <div>
                  <div className="ui-between">
                    <strong>Выбрано · {picked.size} из 20</strong>
                    <button
                      type="button"
                      className="ui-link"
                      onClick={() => pickFirst(false)}
                      disabled={!words.length}
                    >
                      {words.length > 20 ? "Первые 20" : "Выбрать все"}
                    </button>
                  </div>
                  {words.some((item) => misses.has(item.word.id)) && (
                    <button
                      type="button"
                      className="ui-link"
                      onClick={() => pickFirst(true)}
                    >
                      С ошибкой или подсказкой
                    </button>
                  )}
                  <p className="ui-sub">
                    Доступные ученику слова из текущей выборки.{" "}
                    {source === "context"
                      ? "В примере слово должно встречаться ровно один раз. Если примеров несколько, здесь показан первый подходящий. Нажмите «Проверить задания», чтобы увидеть итоговые вопросы."
                      : source === "definition"
                        ? "Подойдут определения без самого слова."
                        : "Нужен заполненный перевод."}
                  </p>
                </div>
                <div className="voc-pick">
                  {words.map(({ word, prompt }) => (
                    <label key={word.id} className="ui-check">
                      <input
                        type="checkbox"
                        checked={picked.has(word.id)}
                        disabled={!picked.has(word.id) && picked.size >= 20}
                        onChange={(e) => {
                          const next = new Map(picked);
                          if (e.target.checked)
                            next.set(word.id, word.revision);
                          else next.delete(word.id);
                          setPicked(next);
                        }}
                      />
                      <span>
                        <strong lang="en">{word.term}</strong>
                        <span className="ui-sub">{prompt}</span>
                      </span>
                    </label>
                  ))}
                  {!words.length && (
                    <p>
                      Подходящих слов нет. Выберите другой вид упражнения или
                      измените фильтры словаря.
                    </p>
                  )}
                </div>
              </fieldset>
            )}
            {confirm && lesson && (
              <>
                <strong>{title(lesson)}</strong>
                <p>
                  {homework
                    ? "После подтверждения ученик увидит задания в уроке и в «Моих работах»."
                    : "Скрытые блоки появятся в уроке и в вашем списке для разминки."}{" "}
                  {homework &&
                    due &&
                    "Сдать до " +
                      dateLabel(due, {
                        day: "numeric",
                        month: "long",
                        year: "numeric",
                      }) +
                      "."}
                </p>
                {confirm.length < picked.size && (
                  <p className="ui-sub">
                    Одинаковые вопросы объединены. Подойдёт любой из указанных
                    ответов.
                  </p>
                )}
                <ol className="voc-preview">
                  {confirm.map(({ prompt, accepted }) => (
                    <li key={prompt}>
                      {prompt}
                      <div className="ui-sub">
                        Ответ · {accepted.join(" / ")}
                      </div>
                    </li>
                  ))}
                </ol>
                <p className="ui-sub">
                  Каждый вопрос станет отдельным упражнением. Ответы проверяются
                  автоматически. Изменения словаря не затронут уже выданные
                  задания.
                </p>
              </>
            )}
            {stale && (
              <div role="alert" className="voc-conflict">
                Слова или урок изменились. Проверьте выбор заново.
                <button
                  type="button"
                  className="ui-link"
                  onClick={() => {
                    setConfirm(undefined);
                    setPicked(new Map());
                    setLesson(undefined);
                    setRequest(requestId());
                  }}
                >
                  Выбрать заново
                </button>
              </div>
            )}
            <Message error={form.error} />
            <div className="ui-form-foot">
              {confirm && (
                <button
                  type="button"
                  className="ui-link"
                  disabled={form.busy}
                  onClick={() => {
                    setConfirm(undefined);
                    form.clearError();
                  }}
                >
                  Назад
                </button>
              )}
              <button
                type="submit"
                className="ui-btn"
                disabled={!lesson || !picked.size || !!stale || form.busy}
              >
                {form.busy
                  ? "Сохраняем…"
                  : !confirm
                    ? "Проверить задания"
                    : homework
                      ? "Назначить на дом"
                      : "Добавить в разминку"}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
