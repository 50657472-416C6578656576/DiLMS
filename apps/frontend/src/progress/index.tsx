import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api";
import {
  addMonth,
  dateLabel,
  errorText,
  Message,
  useStudio,
  workStatuses,
} from "../studio";
import type { Lesson, Student, WorkStatus } from "../types";
import { Comparison, Works, type Answer } from "./Works";
import "./progress.css";

type Summary = {
  total: number;
  first_correct: number;
  independent: number;
  assisted: number;
  average_score: number | null;
};
type Results = {
  lessons: Partial<Record<Lesson["status"], number>>;
  minutes: number;
  homework: Record<WorkStatus, number>;
  words: {
    count: number;
    choices: number;
    recognized: number;
    written: number;
    produced: number;
    assisted: number;
  };
  attempts: Summary & {
    checked: number;
    correct: number;
    retries: number;
    corrected: number;
    ungraded: number;
  };
  skills: {
    skill: string;
    current: Summary;
    previous: Summary;
    mistakes: number;
  }[];
  answers: Answer[];
};

function ratio(n: number, total: number) {
  return total ? n + " из " + total : "—";
}

function ResultsCard({ data }: { data: Results }) {
  const { lessons, minutes, homework, words, attempts: a, answers } = data;
  const { completed = 0, missed = 0, cancelled = 0, planned = 0 } = lessons;
  const status = (Object.keys(homework) as WorkStatus[]).map(
    (k) => workStatuses[k] + " " + homework[k],
  );
  const grades = answers.filter((x) => x.score !== null);
  const tests = answers.filter((x) => x.is_test);
  return (
    <section className="ui-card ui-stack">
      <h2>Итоги месяца</h2>
      <div className="perf-facts">
        <div>
          <h3>Занятия</h3>
          <strong>
            {Math.floor(minutes / 60)} ч {minutes % 60} мин
          </strong>
          <p>
            Проведено {completed} · Пропущено {missed}
          </p>
          <p>
            Посещаемость{" "}
            {completed + missed
              ? Math.round((completed * 100) / (completed + missed)) + "%"
              : "—"}
          </p>
          <p>
            Отменено {cancelled} · В плане {planned}
          </p>
        </div>
        <div>
          <h3>Домашние задания</h3>
          <strong>{Object.values(homework).reduce((s, n) => s + n, 0)}</strong>
          <p>{status.join(" · ") || "Заданий пока нет"}</p>
          <p>Текущий статус заданий с уроков этого месяца</p>
        </div>
        <div>
          <h3>Слова на повторении</h3>
          <strong>{words.count}</strong>
          <p>Узнано без помощи · {ratio(words.recognized, words.choices)}</p>
          <p>Написано без помощи · {ratio(words.produced, words.written)}</p>
          <p>С подсказкой · {words.assisted}</p>
        </div>
        <div>
          <h3>Попытки</h3>
          <strong>{a.total}</strong>
          <p>С подсказкой · {a.assisted}</p>
          <p>Повторные · {a.retries}</p>
          <p>Исправлено заданий · {a.corrected}</p>
        </div>
        <div>
          <h3>Верно с первого раза</h3>
          <strong>{ratio(a.first_correct, a.independent)}</strong>
          <p>Без подсказки, по автопроверке</p>
          <p>Верно за все попытки · {ratio(a.correct, a.checked)}</p>
          <p>Свободные ответы без оценки · {a.ungraded}</p>
        </div>
        <div>
          <h3>Оценки преподавателя</h3>
          <strong>{grades.length}</strong>
          {a.average_score !== null && (
            <p>
              Средний балл · {a.average_score.toLocaleString("ru-RU")} из 100
            </p>
          )}
          <p>Тестов · {tests.length}</p>
          {tests.length > 0 && (
            <p>
              Баллы за тесты из 100 ·{" "}
              {tests.map((x) => x.score ?? "—").join(", ")}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

function SkillScore({ score }: { score: Summary }) {
  if (!score.total) return <td>—</td>;
  return (
    <td>
      <strong>{ratio(score.first_correct, score.independent)}</strong>
      {score.average_score !== null && (
        <div>Средний балл · {score.average_score.toLocaleString("ru-RU")}</div>
      )}
      <div className="ui-detail">
        Попыток {score.total} · С помощью {score.assisted}
      </div>
    </td>
  );
}

function Skills({
  skills,
  month,
}: {
  skills: Results["skills"];
  month: string;
}) {
  const repeated = skills.filter((s) => s.mistakes >= 2);
  return (
    <section className="ui-card ui-stack">
      <h2>Навыки и темы</h2>
      {!skills.length ? (
        <p className="ui-sub">
          Здесь появятся результаты заданий с указанным навыком или темой.
        </p>
      ) : (
        <>
          <p className="ui-sub">
            Показываем, сколько заданий с автопроверкой получилось с первой
            попытки без подсказки. Средний балл учитывает все оценки
            преподавателя по шкале от 0 до 100.
          </p>
          <table className="perf-skills">
            <thead>
              <tr>
                <th>Навык</th>
                <th>
                  {dateLabel(addMonth(month, -1) + "-01", { month: "long" })}
                </th>
                <th>{dateLabel(month + "-01", { month: "long" })}</th>
              </tr>
            </thead>
            <tbody>
              {skills.map((row) => (
                <tr key={row.skill}>
                  <th scope="row">{row.skill}</th>
                  <SkillScore score={row.previous} />
                  <SkillScore score={row.current} />
                </tr>
              ))}
            </tbody>
          </table>
          <div>
            <h3>Повторяющиеся ошибки</h3>
            <p className="ui-sub">
              {repeated.length
                ? "Задания с ошибками по темам за месяц · " +
                  repeated
                    .map((s) => s.skill + " (" + s.mistakes + ")")
                    .join(", ")
                : "Пока нет тем с ошибками в двух разных заданиях за месяц."}
            </p>
          </div>
        </>
      )}
    </section>
  );
}

export function Performance({
  student,
  month,
}: {
  student: Student;
  month: string;
}) {
  const [data, setData] = useState<Results>();
  const [error, setError] = useState("");
  const { state } = useStudio();
  const sequence = useRef(0);
  const reload = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const results = await api<Results>(`progress/${student.id}/${month}`);
      if (request !== sequence.current) return;
      setData(results);
      setError("");
    } catch (e) {
      if (request !== sequence.current) return;
      if (e instanceof ApiError && [401, 403, 404].includes(e.status))
        setData(undefined);
      setError(errorText(e));
    }
  }, [student.id, month]);
  useEffect(() => {
    void reload();
    return () => {
      sequence.current++;
    };
  }, [state, reload]);

  return (
    <div className="ui-stack">
      {error && (
        <div className="ui-card ui-between">
          <Message error={error} />
          <button className="ui-link" onClick={reload}>
            Обновить результаты
          </button>
        </div>
      )}
      {data ? (
        <>
          <ResultsCard data={data} />
          <Skills skills={data.skills} month={month} />
          <Comparison answers={data.answers} zone={student.timezone} />
          <Works
            answers={data.answers}
            student={student}
            month={month}
            reload={reload}
          />
        </>
      ) : (
        !error && <p role="status">Загружаем результаты…</p>
      )}
    </div>
  );
}
