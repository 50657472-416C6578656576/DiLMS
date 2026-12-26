import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Lightbulb, RotateCcw } from "lucide-react";
import { ApiError, requestId } from "../api";
import { Panda, type PandaHandle } from "../Panda";
import { dateLabel, errorText, Message } from "../studio";
import { Definition, Examples } from "./EntryCard";
import Pronounce from "./Pronounce";
import WordGuide from "./WordGuide";
import {
  followUps,
  grade,
  hintFor,
  outcome,
  promptFor,
  resolveQuestion,
  solution,
  type Index,
  type Question,
} from "./training";
import type { Entry, useVocabulary } from "./useVocabulary";

type Props = {
  questions: Question[];
  index: Index;
  scheduled: boolean;
  preview: boolean;
  mascot: boolean;
  busy: boolean;
  train: ReturnType<typeof useVocabulary>["train"];
  onClose: () => void;
  again?: () => void;
};
type Attempt = {
  answer: string;
  assisted: boolean;
  request_id: string;
  remembered?: boolean;
};
type Result = {
  correct: boolean;
  typo: boolean;
  alternative: boolean;
  assisted: boolean;
  answer: string;
};
type Score = {
  right: number;
  alternative: number;
  helped: number;
  wrong: number;
  skipped: number;
  fixed: number;
  seen: number;
};

function Answer({ word, example }: { word: Entry; example?: number }) {
  const examples = word.examples.slice();
  if (example) examples.unshift(...examples.splice(example, 1));
  return (
    <div className="train-answer" aria-live="polite">
      <div className="voc-spoken">
        <strong lang="en">{word.term}</strong>
        <Pronounce term={word.term} />
      </div>
      {word.translation && <p>{word.translation}</p>}
      {!!word.aliases?.length && (
        <p className="ui-sub">
          Другие варианты · <span lang="en">{word.aliases.join(", ")}</span>
        </p>
      )}
      {word.definition && <Definition value={word.definition} />}
      {!!examples.length && <Examples key={word.id} values={examples} />}
      <WordGuide term={word.term} />
    </div>
  );
}

function instruction(question: Question) {
  if (question.mode === "definition") return "Какое слово описано?";
  if (question.mode === "context") return "Вставьте слово или фразу";
  const lang = question.direction === "en" ? "английском" : "русском";
  if (question.mode === "choice") return "Выберите ответ на " + lang;
  return (
    (question.mode === "cards" ? "Вспомните" : "Напишите") +
    " перевод на " +
    lang
  );
}

function Summary({
  score,
  preview,
  scheduled,
  repeats,
  again,
  onClose,
}: Pick<Props, "preview" | "scheduled" | "again" | "onClose"> & {
  score: Score;
  repeats: number;
}) {
  return (
    <div className="train-summary" role="status">
      <h3 tabIndex={-1} data-train-focus>
        Тренировка завершена
      </h3>
      {score.seen > 0 ? (
        <p>Просмотрено карточек · {score.seen}</p>
      ) : (
        <dl>
          <div>
            <dt>Верно без подсказки</dt>
            <dd>{score.right}</dd>
          </div>
          <div>
            <dt>Верно с подсказкой</dt>
            <dd>{score.helped}</dd>
          </div>
          {score.alternative > 0 && (
            <div>
              <dt>Другой верный вариант</dt>
              <dd>{score.alternative}</dd>
            </div>
          )}
          <div>
            <dt>Не вспомнили</dt>
            <dd>{score.wrong}</dd>
          </div>
        </dl>
      )}
      {repeats > 0 && (
        <p>
          На закреплении верно · {score.fixed} из {repeats}
        </p>
      )}
      {score.skipped > 0 && <p>Пропущено после изменений · {score.skipped}</p>}
      <p className="ui-sub">
        {preview
          ? "Прогресс ученика не изменился."
          : scheduled
            ? "Первые ответы сохранены. Повторные попытки не меняют сроки."
            : "Расписание осталось прежним."}
      </p>
      <button type="button" className="ui-btn" onClick={onClose}>
        Готово
      </button>
      {again && (
        <button type="button" className="ui-link" onClick={again}>
          Новая тренировка
        </button>
      )}
    </div>
  );
}

export default function TrainingRound({
  questions,
  index,
  scheduled,
  preview,
  mascot,
  busy,
  train,
  onClose,
  again,
}: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const panda = useRef<PandaHandle>(null);
  const saving = useRef(false);
  const [position, move] = useState(0);
  const [repeats, setRepeats] = useState<Question[]>([]);
  const [input, setInput] = useState("");
  const [assisted, hint] = useState(false);
  const [revealed, reveal] = useState(false);
  const [result, setResult] = useState<Result>();
  const [failure, setFailure] = useState<{
    attempt: Attempt;
    message: string;
    uncertain: boolean;
  }>();
  const [score, setScore] = useState<Score>({
    right: 0,
    alternative: 0,
    helped: 0,
    wrong: 0,
    skipped: 0,
    fixed: 0,
    seen: 0,
  });
  const extra = position >= questions.length;
  const round = extra ? repeats : questions;
  const step = extra ? position - questions.length : position;
  const question = round[step];
  const record = scheduled && !extra && !preview;
  // A poll can see a committed grade before the lost response is retried.
  // Keep the original request available without relaxing word/visibility checks.
  const view =
    question &&
    resolveQuestion(index, question, record, !!result || failure?.uncertain);
  const word = view?.item.word;
  const invalid = !!question && !view;
  const cards = question?.mode === "cards";

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const current = panel.current;
      current?.closest("dialog")?.scrollTo(0, 0);
      current
        ?.querySelector<HTMLElement>("[data-train-focus]")
        ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [position, revealed, result, failure, invalid]);

  function next() {
    setFailure(undefined);
    hint(false);
    reveal(false);
    setResult(undefined);
    setInput("");
    move(position + 1);
  }

  async function submit(attempt: Attempt) {
    if (!view || !word || busy || saving.current || result) return;
    saving.current = true;
    try {
      const { answer, assisted, remembered } = attempt;
      const { correct, typo, alternative } = record
        ? await train({
            ...attempt,
            id: question.id,
            revision: question.revision,
            review_revision: question.review,
            mode: question.mode,
            direction: question.direction,
            example: question.example,
          })
        : cards
          ? { correct: !!remembered, typo: false, alternative: false }
          : grade(index, view.item, question, answer);
      if (correct) panda.current?.cheer();
      setFailure(undefined);
      const { bucket, repeat } = outcome(question, record, extra, {
        correct,
        alternative,
        assisted,
      });
      if (bucket) setScore({ ...score, [bucket]: score[bucket] + 1 });
      if (repeat) {
        setRepeats(followUps(index, [...repeats, question]));
      }
      if (cards && revealed) next();
      else setResult({ correct, typo, alternative, assisted, answer });
    } catch (e) {
      // Retrying a lost response must use the exact same request and answer.
      setFailure({
        attempt,
        message: errorText(e),
        uncertain: !(
          e instanceof ApiError &&
          e.status >= 400 &&
          e.status < 500
        ),
      });
    } finally {
      saving.current = false;
    }
  }

  function answer(value: string, remembered?: boolean) {
    void submit({
      answer: value,
      assisted,
      request_id: requestId(),
      ...(cards ? { remembered: !!remembered } : {}),
    });
  }

  const title = !question
    ? "Итоги"
    : extra
      ? "Закрепление"
      : preview
        ? "Предпросмотр"
        : scheduled
          ? "По расписанию"
          : "Свободная тренировка";

  return (
    <div className="ui-form voc-training" ref={panel}>
      <div className="train-top">
        <div>
          <div className="ui-between ui-sub">
            <strong>{title}</strong>
            <span>
              {question ? step + 1 : questions.length} из{" "}
              {question ? round.length : questions.length}
            </span>
          </div>
          <progress
            aria-label={title}
            value={question ? step + Number(!!result) : questions.length}
            max={question ? round.length : questions.length}
          />
        </div>
        {mascot && <Panda role={preview ? "teacher" : "student"} ref={panda} />}
      </div>
      {!question ? (
        <Summary
          score={score}
          repeats={repeats.length}
          scheduled={scheduled}
          preview={preview}
          again={again}
          onClose={onClose}
        />
      ) : !view || !word ? (
        <>
          <p role="status">
            Карточка изменилась или больше недоступна. Пропустим её.
          </p>
          <button
            type="button"
            className="ui-btn"
            data-train-focus
            disabled={busy}
            onClick={() => {
              if (!result) setScore({ ...score, skipped: score.skipped + 1 });
              next();
            }}
          >
            Дальше
          </button>
        </>
      ) : failure ? (
        <>
          <Message error={failure.message} />
          <button
            type="button"
            className="ui-btn"
            data-train-focus
            disabled={busy}
            onClick={() => void submit(failure.attempt)}
          >
            Повторить отправку
          </button>
          {!failure.uncertain && (
            <button
              type="button"
              className="ui-link"
              disabled={busy}
              onClick={() => setFailure(undefined)}
            >
              Вернуться к заданию
            </button>
          )}
        </>
      ) : result || revealed ? (
        <>
          {result && (
            <div
              className={
                "train-feedback " + (result.correct ? "good" : "retry")
              }
              role="status"
            >
              <strong>
                {result.alternative
                  ? "Ваш вариант тоже подходит"
                  : result.correct
                    ? result.assisted
                      ? "Верно с подсказкой"
                      : "Верно"
                    : result.typo
                      ? "Почти! Проверьте написание"
                      : result.answer
                        ? "Пока неверно"
                        : "Запомним вместе"}
              </strong>
              {!!result.answer &&
                (question.mode !== "choice" ||
                  view.choices.includes(result.answer)) &&
                result.answer !== solution(word, question.direction) && (
                  <p>
                    Ваш ответ ·{" "}
                    <span lang={question.direction}>{result.answer}</span>
                  </p>
                )}
              {result.alternative && (
                <p>
                  {record
                    ? "Слово из этой карточки повторим завтра."
                    : "На карточке — другой вариант."}
                </p>
              )}
            </div>
          )}
          <Answer
            word={word}
            example={
              question.mode === "context" ? view.item.example : undefined
            }
          />
          {record && result && !result.alternative && word.review && (
            <p className="ui-sub">
              Следующее повторение — {dateLabel(word.review.due_on)}
            </p>
          )}
          {cards && revealed && (record || preview) ? (
            <div className="train-two">
              <button
                className="ui-btn ui-soft"
                type="button"
                disabled={busy}
                onClick={() => answer("", false)}
              >
                <RotateCcw aria-hidden />
                Пока нет
              </button>
              <button
                className="ui-btn"
                type="button"
                data-train-focus
                disabled={busy}
                onClick={() => answer("", true)}
              >
                <Check aria-hidden />
                Вспомнил
              </button>
            </div>
          ) : (
            <button
              type="button"
              data-train-focus
              className="ui-btn"
              disabled={busy}
              onClick={() => {
                if (cards && revealed)
                  setScore({ ...score, seen: score.seen + 1 });
                next();
              }}
            >
              Дальше
              <ArrowRight aria-hidden />
            </button>
          )}
        </>
      ) : (
        <>
          {extra && step === 0 && (
            <p className="ui-sub">
              Напишите ещё раз без подсказки. Этот круг не меняет расписание.
            </p>
          )}
          <div className="train-question" aria-live="polite">
            <span>{instruction(question)}</span>
            <h3
              lang={
                question.mode === "definition" ||
                question.mode === "context" ||
                question.direction === "ru"
                  ? "en"
                  : "ru"
              }
            >
              {promptFor(view.item, question.mode, question.direction)}
            </h3>
            {assisted && (
              <p className="train-hint">
                {hintFor(solution(word, question.direction))}
              </p>
            )}
          </div>
          {cards ? (
            <button
              type="button"
              className="ui-btn"
              data-train-focus
              onClick={() => reveal(true)}
            >
              Показать ответ
            </button>
          ) : question.mode === "choice" ? (
            <div className="train-two">
              {view.choices.map((option, i) => (
                <button
                  type="button"
                  key={option}
                  data-train-focus={i === 0 ? true : undefined}
                  lang={question.direction}
                  className="ui-btn ui-soft"
                  disabled={busy}
                  onClick={() => answer(option)}
                >
                  {option}
                </button>
              ))}
            </div>
          ) : (
            <form
              className="train-write"
              onSubmit={(e) => {
                e.preventDefault();
                if (input.trim()) answer(input.trim());
              }}
            >
              <input
                aria-label="Ваш ответ"
                data-train-focus
                lang={question.direction}
                placeholder="Ваш ответ"
                value={input}
                readOnly={busy}
                maxLength={500}
                onChange={(e) => setInput(e.target.value)}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="off"
                enterKeyHint="done"
              />
              <button className="ui-btn" disabled={!input.trim() || busy}>
                Проверить
              </button>
            </form>
          )}
          <div className="ui-between train-help">
            {!extra &&
              !cards &&
              !assisted &&
              hintFor(solution(word, question.direction)) !==
                solution(word, question.direction) && (
                <button
                  type="button"
                  className="ui-link"
                  disabled={busy}
                  onClick={() => hint(true)}
                >
                  <Lightbulb aria-hidden />
                  Подсказка
                </button>
              )}
            {(!cards || record || preview) && (
              <button
                type="button"
                disabled={busy}
                className="ui-link"
                onClick={() => answer("")}
              >
                Не знаю
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
