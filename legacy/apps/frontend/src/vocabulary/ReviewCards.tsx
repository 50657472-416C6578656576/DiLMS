import { useLayoutEffect, useMemo, useState } from "react";
import { stopPronunciation } from "./pronunciation";
import { ArrowRight, BookOpenCheck, Layers, Play } from "lucide-react";
import { Modal, useStudio } from "../studio";
import type { Entry, useVocabulary } from "./useVocabulary";
import {
  buildDeck,
  makeIndex,
  practicePool,
  planQuestions,
  type Format,
  type Question,
  type Settings,
} from "./training";
import TrainingRound from "./TrainingRound";
import "./review.css";

type Props = {
  entries: Entry[];
  all: Entry[];
  teacher: boolean;
  archived: boolean;
  quick: boolean;
  busy: boolean;
  train: ReturnType<typeof useVocabulary>["train"];
};

const formats: Record<Format, string> = {
  mixed: "Смешанная тренировка",
  choice: "Выбор ответа",
  write: "Письменный ответ",
  definition: "По определению",
  context: "Пропуск в примере",
  cards: "Карточки",
};

const description: Record<Format, string> = {
  mixed:
    "Чередуем выбор и ввод ответа. Если есть определения и примеры, добавим задания по ним.",
  choice:
    "Выберите верный ответ среди слов из словаря. Для выбора нужны разные варианты.",
  write:
    "Напишите перевод без подсказки. Регистр букв и лишние пробелы не важны.",
  definition: "Вспомните английское слово по его определению на английском.",
  context: "Впишите английское слово или фразу, пропущенную в примере.",
  cards: "Вспомните перевод, откройте ответ и проверьте себя.",
};

function dayLabel(day: string) {
  return new Date(day + "T12:00:00Z").toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}

export default function ReviewCards({
  entries,
  all,
  teacher,
  archived,
  quick,
  busy,
  train,
}: Props) {
  const { state } = useStudio();
  const index = useMemo(() => makeIndex(all), [all]);
  const { available, fresh, due, later, queue } = practicePool(index, entries);
  const [dialog, open] = useState<"scheduled" | "free" | undefined>(
    quick && available.length
      ? queue.length
        ? "scheduled"
        : "free"
      : undefined,
  );
  const [settings, configure] = useState<Settings>({
    format: "mixed",
    direction: "en",
    limit: quick ? 5 : 10,
  });
  const scheduled = !teacher && dialog === "scheduled";
  useLayoutEffect(() => {
    if (dialog) stopPronunciation();
  }, [dialog]);
  const source = scheduled ? queue : available;
  const [questions, start] = useState<Question[] | undefined>(() =>
    dialog ? buildDeck(index, source, settings, scheduled) : undefined,
  );
  const { format, direction, limit } = settings;
  const fixed = format === "definition" || format === "context";
  const count =
    dialog && !questions ? planQuestions(index, source, settings).length : 0;
  const next = later.map(({ word }) => word.review!.due_on).sort()[0];
  const preview = teacher || archived;

  function close() {
    if (busy) return;
    start(undefined);
    open(undefined);
  }
  if (!dialog && !available.length) {
    if (quick)
      return (
        <p role="status" className="voc-review ui-sub">
          Для быстрого повтора пока нет подходящих слов. Добавьте перевод,
          определение или пример со словом.
        </p>
      );
    return entries.length && !archived ? (
      <p className="voc-review ui-sub">
        Для тренировки добавьте перевод, определение или пример со словом.
        Подойдут записи, доступные ученику.
      </p>
    ) : null;
  }

  return (
    <section className="voc-review" aria-label="Тренировка слов">
      <div>
        <strong>
          <Layers aria-hidden size={18} /> Тренировка слов
        </strong>
        <div className="voc-counts ui-sub">
          <span>Новых · {fresh.length}</span>
          <span>К повторению · {due.length}</span>
          <span>Позже · {later.length}</span>
        </div>
        {!queue.length && next && (
          <div className="ui-sub">Следующее повторение — {dayLabel(next)}</div>
        )}
      </div>
      <div className="ui-row">
        {!preview && queue.length > 0 && (
          <button
            type="button"
            className="ui-btn"
            disabled={busy}
            onClick={() => open("scheduled")}
          >
            <Play size={16} aria-hidden />
            Повторить слова
          </button>
        )}
        <button
          type="button"
          className={preview || !queue.length ? "ui-btn" : "ui-link"}
          disabled={busy}
          onClick={() => open("free")}
        >
          {preview ? "Предпросмотр тренировки" : "Свободная тренировка"}
        </button>
      </div>
      {dialog && (
        <Modal title="Тренировка слов" onClose={close}>
          {questions ? (
            <TrainingRound
              questions={questions}
              scheduled={scheduled && !archived}
              preview={preview}
              mascot={state.mascot}
              index={index}
              train={train}
              busy={busy}
              onClose={close}
              again={
                available.length
                  ? () => {
                      start(undefined);
                      if (!queue.length) open("free");
                    }
                  : undefined
              }
            />
          ) : (
            <div className="ui-form voc-training">
              <div className="train-note">
                <BookOpenCheck aria-hidden size={20} />
                <div>
                  <strong>
                    {preview
                      ? "Предпросмотр"
                      : scheduled
                        ? "По расписанию"
                        : "Свободная тренировка"}
                  </strong>
                  <p>
                    {preview
                      ? "Результаты ученика останутся без изменений."
                      : scheduled
                        ? "Первый ответ определит дату повтора. В конце письменно закрепим ошибки, ответы с подсказкой и первый верный выбор."
                        : "Любые слова из выбранных. Ответы не изменят расписание."}
                  </p>
                </div>
              </div>
              <label>
                Формат
                <select
                  aria-label="Формат"
                  value={format}
                  onChange={(e) =>
                    configure({ ...settings, format: e.target.value as Format })
                  }
                >
                  {Object.entries(formats).map(([id, title]) => (
                    <option value={id} key={id}>
                      {title}
                    </option>
                  ))}
                </select>
                <small>
                  {format === "mixed" && direction === "ru"
                    ? "Чередуем выбор и ввод перевода на русском."
                    : description[format]}
                </small>
              </label>
              {!fixed && (
                <fieldset>
                  <legend>Направление</legend>
                  <div className="train-toggle">
                    {(["en", "ru"] as const).map((lang) => (
                      <button
                        key={lang}
                        type="button"
                        aria-pressed={direction === lang}
                        onClick={() =>
                          configure({ ...settings, direction: lang })
                        }
                      >
                        {lang === "en" ? "RU → EN" : "EN → RU"}
                      </button>
                    ))}
                  </div>
                </fieldset>
              )}
              <fieldset>
                <legend>Слов за тренировку</legend>
                <div className="train-toggle">
                  {[5, 10, 20].map((size) => (
                    <button
                      type="button"
                      key={size}
                      aria-pressed={limit === size}
                      onClick={() => configure({ ...settings, limit: size })}
                    >
                      {size}
                    </button>
                  ))}
                </div>
              </fieldset>
              <p className="ui-sub" role="status">
                {count
                  ? "Уникальных вопросов · " +
                    Math.min(limit, count) +
                    " из " +
                    count
                  : !source.length
                    ? "Всё повторили. Можно запустить свободную тренировку."
                    : "Для этого формата нет подходящих слов. Смените формат, направление или фильтры."}
              </p>
              <button
                type="button"
                className="ui-btn"
                disabled={busy || !count}
                onClick={() =>
                  start(buildDeck(index, source, settings, scheduled))
                }
              >
                Начать <ArrowRight size={17} aria-hidden />
              </button>
            </div>
          )}
        </Modal>
      )}
    </section>
  );
}
