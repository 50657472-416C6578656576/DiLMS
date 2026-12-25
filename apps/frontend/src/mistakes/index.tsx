import { useState } from "react";
import { LockKeyhole, Plus, RefreshCw } from "lucide-react";
import { dueLabel } from "../classroom/common";
import { dateLabel, dayKey, localTime, Message, useStudio } from "../studio";
import type { Attempt, Student } from "../types";
import { categories, Edit, type Entry, useRead } from "./shared";
import "./style.css";

export { Warmup } from "./Warmup";

type Answer = Omit<Attempt, "homework">;
type RecordRow = Entry & {
  attempts: Answer[];
  steps: { step: number; prompt: string; attempts: Answer[] }[];
  warmups: { id: number; prompt: string; attempts: Answer[] }[];
};

function Answers({ attempts }: { attempts: Answer[] }) {
  const zone = useStudio().state.me.timezone;
  return attempts.length ? (
    <ol className="mistake-answers">
      {attempts.map((a) => (
        <li key={a.id}>
          <div>{a.value}</div>
          <div className="ui-detail">
            {a.correct === null
              ? "На проверке"
              : a.correct
                ? "Верно"
                : "Ошибка"}{" "}
            · {a.assisted ? "с помощью" : "самостоятельно"} ·{" "}
            {dateLabel(dayKey(a.created, zone))}, {localTime(a.created, zone)}
          </div>
          {a.comment && <p>Комментарий · {a.comment}</p>}
        </li>
      ))}
    </ol>
  ) : (
    <p className="ui-sub">Пока нет отправленных ответов.</p>
  );
}

function OriginalAnswer({ entry }: { entry: RecordRow }) {
  const firstError = entry.attempts.findIndex((a) => a.correct === false);
  const correction =
    entry.correction ||
    (firstError >= 0 &&
      entry.attempts.slice(firstError + 1).find((attempt) => attempt.correct)
        ?.value);
  return (
    <p>
      <strong>{entry.answer}</strong>
      {correction && <> → {correction}</>}
    </p>
  );
}

function History({ entry }: { entry: RecordRow }) {
  return (
    <details>
      <summary>История ответов</summary>
      <div className="mistake-stack">
        {entry.source && (
          <div>
            <strong>Домашняя работа</strong>
            <p>{entry.prompt}</p>
            <Answers attempts={entry.attempts} />
          </div>
        )}
        {entry.steps.map((row) => (
          <div key={row.step}>
            <strong>Закрепление · {row.step}</strong>
            <p>{row.prompt}</p>
            <Answers attempts={row.attempts} />
          </div>
        ))}
        {entry.warmups.map((row) => (
          <div key={row.id}>
            <strong>Разминка</strong>
            <p>{row.prompt}</p>
            <Answers attempts={row.attempts} />
          </div>
        ))}
      </div>
    </details>
  );
}

function Journal({ student }: { student: Student }) {
  const { data, error, reload } = useRead<{ entries: RecordRow[] }>(
    "mistakes/" + student.id,
  );
  const [editing, edit] = useState<{ entry?: Entry }>();
  const zone = useStudio().state.me.timezone;
  const groups = new Map<string, RecordRow[]>();
  for (const entry of data?.entries ?? []) {
    const skill = entry.skill.toLocaleLowerCase();
    if (!groups.has(skill)) groups.set(skill, []);
    groups.get(skill)!.push(entry);
  }
  return (
    <section className="ui-card mistake-stack">
      <div className="ui-between">
        <h2>Журнал ошибок</h2>
        <button
          type="button"
          className="ui-icon"
          aria-label="Обновить журнал ошибок"
          onClick={reload}
        >
          <RefreshCw size={17} />
        </button>
      </div>
      <div className="ui-between">
        <span className="ui-row ui-detail">
          <LockKeyhole />
          Только мне
        </span>
        {!student.archived && (
          <button type="button" className="ui-link" onClick={() => edit({})}>
            <Plus />
            Добавить ошибку
          </button>
        )}
      </div>
      <Message error={error} />
      {!error && !data && <p role="status">Загружаем записи…</p>}
      {data && !data.entries.length && (
        <p className="ui-sub">
          Здесь появятся первые ошибки в домашней работе и ваши записи.
        </p>
      )}
      {Array.from(groups, ([skill, rows]) => (
        <section key={skill} className="mistake-group">
          <h3>
            {rows[0].skill || "Без навыка"} · {rows.length}
          </h3>
          {rows.map((entry) => (
            <article key={entry.id} className="mistake-entry">
              <div className="ui-row ui-detail">
                <span>{categories[entry.category]}</span>
                <span>
                  {dateLabel(dayKey(entry.created, zone), {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </span>
                {entry.source ? (
                  <a href={"#homework/" + entry.source}>Домашняя работа</a>
                ) : entry.lesson ? (
                  <a href={"#lesson/" + entry.lesson}>С урока</a>
                ) : (
                  "Вручную"
                )}
              </div>
              <OriginalAnswer entry={entry} />
              {entry.note && <p>{entry.note}</p>}
              <div className="ui-between">
                <span className={entry.resolved ? "mistake-done" : "ui-sub"}>
                  {entry.resolved
                    ? "Проверено"
                    : entry.due
                      ? "Повторить " + dueLabel(entry.due)
                      : "На следующем уроке"}
                </span>
                {!student.archived && (
                  <button
                    className="ui-link"
                    type="button"
                    onClick={() => edit({ entry })}
                  >
                    Изменить запись
                  </button>
                )}
              </div>
              {(entry.source || entry.warmups.length > 0) && (
                <History entry={entry} />
              )}
            </article>
          ))}
        </section>
      ))}
      {editing && (
        <Edit
          studentId={student.id}
          entry={editing.entry}
          close={() => {
            edit(undefined);
            reload();
          }}
        />
      )}
    </section>
  );
}

export function Mistakes({ student }: { student: Student }) {
  return <Journal key={student.id} student={student} />;
}
