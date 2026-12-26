import { useLayoutEffect, useState } from "react";
import { api, ApiError } from "../api";
import { useUnsavedChanges } from "../navigation";
import { Message, useStudio, useSubmit } from "../studio";
import { Downloads } from "../classroom/HomeworkFiles";
import type { Block, Student } from "../types";

type Grade = { score: number | null; is_test: boolean; revision: number };
export type Answer = Grade & {
  id: number;
  block: number;
  homework: boolean;
  skill: string;
  prompt: string;
  created: string;
  first: boolean;
  value: string;
  audio: string;
  attachments?: Block["attachments"];
  correct: boolean | null;
  assisted: boolean;
};

function stamp(a: Answer, zone: string) {
  return (
    new Date(a.created).toLocaleString("ru-RU", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: zone,
    }) + (a.homework ? " · Дома" : " · В классе")
  );
}

function mark(a: Answer) {
  const score = a.score === null ? "Без оценки" : a.score + " из 100";
  return a.is_test ? "Тест · " + score : score;
}

function Submitted({ answer }: { answer: Answer }) {
  const a = answer;
  return (
    <div className="perf-submission">
      {a.audio ? (
        <audio
          controls
          preload="none"
          src={a.audio}
          aria-label="Голосовой ответ"
        />
      ) : (
        <p dir="auto">{a.value}</p>
      )}
      <Downloads files={a.attachments} title="Файлы попытки" />
      <div className="ui-detail">
        {a.assisted ? "С подсказкой" : "Без подсказки"}
        {a.correct !== null && (a.correct ? " · Верно" : " · Есть ошибка")}
      </div>
      {(a.is_test || a.score !== null || a.correct === null) && (
        <strong>{mark(a)}</strong>
      )}
    </div>
  );
}

function ComparePair({
  choices,
  answers,
  zone,
}: {
  choices: Answer[];
  answers: Answer[];
  zone: string;
}) {
  const [leftId, setLeft] = useState<number>();
  const [rightId, setRight] = useState<number>();
  const first = choices.find((a) => a.id === leftId) ?? choices[0];
  const other = choices.filter((a) => a.block !== first.block);
  const second = other.find((a) => a.id === rightId) ?? other[other.length - 1];
  function work(
    a: Answer,
    label: string,
    options: Answer[],
    select: (id: number) => void,
  ) {
    const last = answers
      .filter((x) => x.block === a.block && x.homework === a.homework)
      .at(-1)!;
    return (
      <div className="perf-work">
        <label>
          {label}
          <select
            aria-label={label}
            value={a.id}
            onChange={(e) => select(Number(e.target.value))}
          >
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {stamp(o, zone)} · {o.prompt.slice(0, 80)}
              </option>
            ))}
          </select>
        </label>
        <strong dir="auto">{a.prompt}</strong>
        <div>
          <div className="ui-kicker">
            {last === a ? "Единственный ответ" : "Первый ответ"}
          </div>
          <Submitted answer={a} />
        </div>
        {last !== a && (
          <div>
            <div className="ui-kicker">
              Последний ответ · {stamp(last, zone)}
            </div>
            <Submitted answer={last} />
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="perf-pair">
      {work(first, "Первая работа", choices, setLeft)}
      {work(second, "Вторая работа", other, setRight)}
    </div>
  );
}

export function Comparison({
  answers,
  zone,
}: {
  answers: Answer[];
  zone: string;
}) {
  const [selected, setSelected] = useState("");
  const groups = new Map<string, Answer[]>();
  for (const a of answers) {
    if (!a.first || !a.skill) continue;
    if (!groups.has(a.skill)) groups.set(a.skill, []);
    groups.get(a.skill)!.push(a);
  }
  const skills = [...groups.keys()].filter(
    (skill) => new Set(groups.get(skill)!.map((a) => a.block)).size >= 2,
  );
  const skill = skills.includes(selected) ? selected : skills[0];
  return (
    <section className="ui-card ui-form">
      <h2>Сравнение работ</h2>
      {!skill ? (
        <p className="ui-sub">
          Для сравнения нужны первые ответы за месяц на два разных задания с
          одним навыком.
        </p>
      ) : (
        <>
          <label>
            Навык для сравнения
            <select
              aria-label="Навык для сравнения"
              value={skill}
              onChange={(e) => setSelected(e.target.value)}
            >
              {skills.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <ComparePair
            key={skill}
            choices={groups.get(skill)!}
            answers={answers}
            zone={zone}
          />
        </>
      )}
    </section>
  );
}

type GradingProps = {
  student: Student;
  month: string;
  reload: () => Promise<void>;
};

function GradeForm({
  student,
  month,
  answer,
  reload,
  setLocked,
}: GradingProps & { answer: Answer; setLocked: (locked: boolean) => void }) {
  const { notify } = useStudio();
  const [draft, setDraft] = useState<Grade | null>(null);
  const grade = draft ?? answer;
  const conflict = grade.revision !== answer.revision;
  const dirty =
    grade.score !== answer.score || grade.is_test !== answer.is_test;
  const { submit, busy, error, clearError } = useSubmit(async () => {
    try {
      await api("progress/grade", {
        student: student.id,
        month,
        attempt: answer.id,
        score: grade.score,
        is_test: grade.is_test,
        revision: grade.revision,
      });
    } catch (e) {
      if (e instanceof ApiError && [401, 403, 404, 409].includes(e.status))
        await reload();
      throw e;
    }
    await reload();
    setDraft(null);
    notify("Оценка сохранена");
  });
  useUnsavedChanges(dirty || busy);
  useLayoutEffect(() => {
    setLocked(dirty || busy);
    return () => setLocked(false);
  }, [dirty, busy, setLocked]);
  return (
    <form className="ui-form" onSubmit={submit}>
      <div className="ui-row">
        <label>
          Оценка из 100
          <input
            type="number"
            inputMode="numeric"
            min="0"
            max="100"
            step="1"
            disabled={busy}
            value={grade.score ?? ""}
            placeholder="Без оценки"
            onChange={(e) =>
              setDraft({
                ...grade,
                score: e.target.value === "" ? null : Number(e.target.value),
              })
            }
          />
        </label>
        <label className="ui-check">
          <input
            type="checkbox"
            checked={grade.is_test}
            disabled={busy}
            onChange={(e) => setDraft({ ...grade, is_test: e.target.checked })}
          />
          Это тест
        </label>
      </div>
      <div className="ui-row">
        <button
          className="ui-btn"
          type="submit"
          disabled={!dirty || busy || conflict}
        >
          {busy ? "Сохраняем…" : "Сохранить оценку"}
        </button>
        {dirty && !conflict && (
          <button
            type="button"
            className="ui-link"
            disabled={busy}
            onClick={() => {
              setDraft(null);
              clearError();
            }}
          >
            Отменить правку оценки
          </button>
        )}
        <small>
          Оценка видна ученику. Чтобы снять её, очистите поле и сохраните.
        </small>
      </div>
      {conflict ? (
        <div className="ui-field-conflict" role="alert">
          <p>
            Оценку изменили в другой вкладке. Сейчас сохранено «{mark(answer)}».
          </p>
          <button
            type="button"
            className="ui-link"
            onClick={() => {
              setDraft(null);
              clearError();
            }}
          >
            Загрузить сохранённую оценку
          </button>
        </div>
      ) : (
        <Message error={error} />
      )}
    </form>
  );
}

export function Works({
  answers,
  ...props
}: GradingProps & { answers: Answer[] }) {
  const { state } = useStudio();
  const teacher = state.me.teacher;
  const [locked, setLocked] = useState(false);
  const [selected, setSelected] = useState(answers.at(-1)?.id);
  const answer = answers.find((a) => a.id === selected) ?? answers.at(-1);
  const label = teacher ? "Работа для оценки" : "Отправленный ответ";
  if (!answer) return null;
  return (
    <section className="ui-card ui-form">
      <h2>Работы за месяц</h2>
      <label>
        {label}
        <select
          aria-label={label}
          disabled={locked}
          value={answer.id}
          onChange={(e) => setSelected(Number(e.target.value))}
        >
          {[...answers].reverse().map((a) => (
            <option key={a.id} value={a.id}>
              {stamp(a, props.student.timezone)} ·{" "}
              {a.first ? "Первый ответ" : "Повтор"}
              {a.is_test || a.score !== null ? " · " + mark(a) : ""} ·{" "}
              {a.prompt.slice(0, 80)}
            </option>
          ))}
        </select>
      </label>
      <div>
        <div className="ui-detail">
          {answer.skill || "Без темы"} ·{" "}
          {answer.first ? "Первый ответ" : "Повтор"}
        </div>
        <strong dir="auto">{answer.prompt}</strong>
        <Submitted answer={answer} />
      </div>
      {teacher && (
        <GradeForm
          key={answer.id}
          setLocked={setLocked}
          answer={answer}
          {...props}
        />
      )}
    </section>
  );
}
