import { useEffect, useState } from "react";
import { ArrowRight, Lightbulb, RotateCcw } from "lucide-react";
import { api, ApiError, requestId } from "../api";
import { Choices } from "../classroom/Answer";
import { Selection } from "../classroom/Exercises";
import { canSubmit, hasSelection } from "../classroom/formats";
import { ListeningPlayer } from "../classroom/FormatMaterial";
import { ErrorBox, errorText, kinds, useOperation } from "../classroom/common";
import { useStudio } from "../studio";
import { Downloads } from "../classroom/HomeworkFiles";
import type { Block, Student } from "../types";
import "../classroom.css";
import "../classroom/materials.css";

type Overview = {
  skills: { skill: string; count: number }[];
  history: { total: number; correct: number; assisted: number };
};
type Question = {
  id: number;
  revision: string;
  skill: string;
  kind: "gap" | "fix" | "choice" | "multi" | "order" | "match" | "listening";
  file?: string;
  attachments?: Block["attachments"];
  prompt: string;
  choices: string[];
  has_hint: boolean;
};
type Result = { correct: boolean; assisted: boolean };

const unavailable = (e: unknown) =>
  e instanceof ApiError && [401, 403, 404, 409].includes(e.status);

// The dashboard refreshes on focus and periodically while this tab is open.
function usePracticeData<T>(path: string) {
  const { state } = useStudio();
  const [data, setData] = useState<T>();
  const [failure, setFailure] = useState("");
  useEffect(() => {
    let active = true;
    api<T>(path).then(
      (next) => {
        if (!active) return;
        setData(next);
        setFailure("");
      },
      (e) => {
        if (!active) return;
        if (unavailable(e)) setData(undefined);
        setFailure(errorText(e));
      },
    );
    return () => {
      active = false;
    };
  }, [path, state]);
  return { data, failure };
}

function Menu({
  path,
  begin,
}: {
  path: string;
  begin: (ids: number[]) => void;
}) {
  const { data, failure } = usePracticeData<Overview>(path);
  const { busy, error, run } = useOperation();
  const [skill, setSkill] = useState<string | null>(null);
  if (!data)
    return failure ? (
      <ErrorBox message={failure} />
    ) : (
      <p>Подбираем упражнения…</p>
    );
  const { skills, history } = data;
  if (!skills.length)
    return (
      <p>Здесь появятся выполненные упражнения с автоматической проверкой.</p>
    );
  const selected = skills.some((s) => s.skill === skill) ? skill : null;
  async function start() {
    const { ids } = await api<{ ids: number[] }>(path + "/start", {
      skill: selected,
    });
    if (!ids.length)
      throw new ApiError(409, "Эти упражнения больше недоступны.");
    begin(ids);
  }
  return (
    <>
      <h2>Задания из уроков</h2>
      <p>
        Повторите до пяти выполненных упражнений за один подход. Оценки и статус
        домашней работы останутся прежними.
      </p>
      <label>
        Навык для практики
        <select
          value={selected ?? " "}
          onChange={(e) =>
            setSkill(e.target.selectedIndex === 0 ? null : e.target.value)
          }
          disabled={busy}
        >
          <option value=" ">Все навыки</option>
          {skills.map(({ skill, count }) => (
            <option key={skill} value={skill}>
              {skill || "Без навыка"} · {count}
            </option>
          ))}
        </select>
      </label>
      <div className="cr-row">
        <button
          className="cr-button cr-primary"
          disabled={busy}
          onClick={() => void run(start)}
        >
          Начать практику <ArrowRight size={16} />
        </button>
      </div>
      {history.total > 0 && (
        <p className="cr-muted">
          За всё время · ответов {history.total}, верных {history.correct}, с
          подсказкой {history.assisted}
        </p>
      )}
      <ErrorBox message={error || failure} />
    </>
  );
}

type Step = { path: string; last: boolean; next: (result: Result) => void };

function Solve({ path, last, next, question }: Step & { question: Question }) {
  const { busy, error, run } = useOperation();
  const [value, setValue] = useState("");
  const [hint, setHint] = useState("");
  const [pending, setPending] = useState<string>();
  const [result, setResult] = useState<Result>();
  const [expired, setExpired] = useState(false);
  const { id, revision, kind } = question;

  async function send(action: "hint" | "answer") {
    try {
      if (action === "hint") {
        const data = await api<{ hint: string }>(path + "/hint", {
          id,
          revision,
        });
        setHint(data.hint);
        return;
      }
      // A lost response must retry the same answer and request id.
      const request_id = pending ?? requestId();
      setPending(request_id);
      const assisted = !!hint;
      const { correct } = await api<{ correct: boolean }>(path + "/answer", {
        id,
        revision,
        value,
        request_id,
        assisted,
      });
      setResult({ correct, assisted });
    } catch (e) {
      if (unavailable(e)) setExpired(true);
      if (e instanceof ApiError && e.status >= 400 && e.status < 500)
        setPending(undefined);
      throw e;
    }
  }

  if (expired)
    return (
      <ErrorBox message="Упражнение изменилось или стало недоступно. Выберите задания заново." />
    );
  const disabled = busy || !!pending || !!result;
  const change = disabled ? undefined : setValue;
  const field = {
    value,
    disabled,
    maxLength: 16000,
    "aria-label": "Ответ для практики",
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setValue(e.target.value),
  };
  const ready = canSubmit(question, value);
  return (
    <form
      className="cr-stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !result) void run(() => send("answer"));
      }}
    >
      <p className="cr-muted">
        {kinds[kind]}
        {question.skill && " · " + question.skill}
      </p>
      <p className="cr-phrase cr-copy">{question.prompt}</p>
      <Downloads files={question.attachments} title="Файлы к заданию" />
      {kind === "listening" && <ListeningPlayer file={question.file} />}
      {kind === "choice" ? (
        <Choices block={question} value={value} select={change} />
      ) : hasSelection(kind) ? (
        <Selection block={question} value={value} onChange={change} />
      ) : kind === "gap" ? (
        <input {...field} placeholder="Введите пропущенное слово…" />
      ) : (
        <textarea {...field} rows={3} placeholder="Исправьте предложение…" />
      )}
      {hint && (
        <p className="cr-hint cr-copy" role="status">
          {hint}
        </p>
      )}
      <ErrorBox message={error} />
      {result ? (
        <div className="cr-between">
          <strong
            role="status"
            className={result.correct ? "cr-alert" : "cr-alert cr-danger"}
          >
            {result.correct ? "Верно!" : "Пока неверно"}
          </strong>
          <button
            type="button"
            className="cr-button cr-primary"
            onClick={() => next(result)}
          >
            {last ? "Показать итог" : "Дальше"} <ArrowRight size={16} />
          </button>
        </div>
      ) : (
        <div className="cr-row">
          <button className="cr-button cr-primary" disabled={busy || !ready}>
            {pending && !busy ? "Повторить отправку" : "Проверить"}
          </button>
          {question.has_hint && !hint && (
            <button
              type="button"
              className="cr-button cr-quiet"
              disabled={disabled}
              onClick={() => void run(() => send("hint"))}
            >
              <Lightbulb size={17} /> Подсказка
            </button>
          )}
        </div>
      )}
    </form>
  );
}

function Exercise({ id, ...step }: Step & { id: number }) {
  const { data, failure } = usePracticeData<Question>(
    step.path + "/question/" + id,
  );
  if (!data)
    return failure ? (
      <ErrorBox message={failure} />
    ) : (
      <p>Открываем упражнение…</p>
    );
  return <Solve {...step} key={data.revision} question={data} />;
}

function Practice({ path }: { path: string }) {
  const [ids, setIds] = useState<number[]>([]);
  const [results, setResults] = useState<Result[]>([]);
  function begin(next: number[]) {
    setResults([]);
    setIds(next);
  }
  const position = results.length;
  const wrong = ids.filter((_, i) => results[i]?.correct === false);
  return (
    <div className="cr-stack">
      {ids[position] && (
        <h2>
          Задание {position + 1} из {ids.length}
        </h2>
      )}
      {!ids.length ? (
        <Menu path={path} begin={begin} />
      ) : ids[position] ? (
        <Exercise
          key={ids[position]}
          id={ids[position]}
          path={path}
          last={position + 1 === ids.length}
          next={(result) => setResults([...results, result])}
        />
      ) : (
        <>
          <div className="cr-stack cr-close-stack" role="status">
            <h2>Практика завершена</h2>
            <p>
              Верно {ids.length - wrong.length} из {ids.length} · С подсказкой{" "}
              {results.filter((r) => r.assisted).length}
            </p>
          </div>
          {wrong.length > 0 && (
            <div className="cr-row">
              <button
                className="cr-button cr-primary"
                onClick={() => begin(wrong)}
              >
                <RotateCcw size={16} /> Повторить трудные
              </button>
            </div>
          )}
        </>
      )}
      {ids.length > 0 && (
        <div className="cr-row">
          <button className="cr-button cr-quiet" onClick={() => begin([])}>
            К выбору заданий
          </button>
        </div>
      )}
    </div>
  );
}

export function Independent({ student }: { student: Student }) {
  return (
    <section
      className="classroom ui-card"
      aria-label="Самостоятельная практика"
    >
      <Practice key={student.id} path={"independent/" + student.id} />
    </section>
  );
}
