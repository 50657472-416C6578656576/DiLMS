import { useState } from "react";
import { createPortal } from "react-dom";
import { Plus, RefreshCw } from "lucide-react";
import { api } from "../api";
import { dueLabel, kinds, useOperation } from "../classroom/common";
import {
  itemRef,
  lessonRef,
  type Content,
  type Item,
  type Summary,
} from "../library/shared";
import { Message, Modal, useStudio } from "../studio";
import type { Lesson, Room } from "../types";
import { categories, Edit, type Entry, useRead } from "./shared";

type Question = Omit<Content, "hint">;
type Suggestion = Entry & { prepared: Question | null };
type Props = { room: Room; load: () => void };
type ReviewProps = {
  lesson: Lesson;
  entry: Suggestion;
  close: (added?: boolean) => void;
};

const checkable = (kind: string) =>
  ["gap", "choice", "fix", "multi", "order"].includes(kind);

function Review({ lesson, entry, close }: ReviewProps) {
  const { busy, run, error } = useOperation();
  const [book, selectBook] = useState(!entry.prepared);
  const [selected, select] = useState("");
  const [index, choose] = useState(-1);
  const catalog = useRead<{ items: Summary[] }>(book ? "library" : "");
  const detail = useRead<Item>(book && selected ? "library/" + selected : "");
  const items = catalog.data?.items.filter(
    (item) => item.category === "exercise" && item.kinds.some(checkable),
  );
  const bank = detail.data;
  const question = book ? bank?.blocks[index] : entry.prepared;
  const { notify } = useStudio();
  function add() {
    if (!question || (book && !bank)) return;
    const { kind, prompt, accepted, choices, minutes } = question;
    void run(async () => {
      await api("mistakes/" + lesson.student + "/warmup", {
        ...lessonRef(lesson),
        id: entry.id,
        revision: entry.revision,
        source: book && bank ? { ...itemRef(bank), index } : null,
        confirmed: { kind, prompt, accepted, choices, minutes },
      });
      notify("Разминка добавлена. Откройте блок, когда будете готовы.");
      close(true);
    });
  }
  return createPortal(
    <Modal title="Разминка по ошибке" onClose={() => !busy && close()}>
      <div className="ui-form">
        <p>
          <strong>{entry.skill || categories[entry.category]}</strong> ·{" "}
          {entry.answer}
        </p>
        {entry.prepared && (
          <label>
            Источник задания
            <select
              disabled={busy}
              value={book ? "bank" : "prepared"}
              onChange={(e) => selectBook(e.target.value === "bank")}
            >
              <option value="prepared">Подготовлено к домашней работе</option>
              <option value="bank">Банк заданий</option>
            </select>
          </label>
        )}
        {book && (
          <>
            <Message error={catalog.error || detail.error} />
            {!items && !catalog.error && (
              <p role="status">Загружаем банк заданий…</p>
            )}
            {items &&
              (items.length ? (
                <label>
                  Банк заданий
                  <select
                    value={selected}
                    disabled={busy}
                    onChange={(e) => {
                      select(e.target.value);
                      choose(-1);
                    }}
                  >
                    <option value="">Выберите материал</option>
                    {items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {[item.level, item.title].filter(Boolean).join(" · ")}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p className="ui-sub">
                  В банке пока нет заданий с автопроверкой. Можно проверить
                  навык устно и изменить статус записи.
                </p>
              ))}
            {bank && (
              <label>
                Упражнение
                <select
                  value={index}
                  disabled={busy}
                  onChange={(e) => choose(Number(e.target.value))}
                >
                  <option value={-1}>Выберите новый пример</option>
                  {bank.blocks.map(
                    (block, i) =>
                      checkable(block.kind) && (
                        <option key={i} value={i}>
                          {block.prompt}
                        </option>
                      ),
                  )}
                </select>
              </label>
            )}
          </>
        )}
        {question && (
          <div className="mistake-preview mistake-stack">
            <div className="ui-kicker">{kinds[question.kind]}</div>
            <strong>{question.prompt}</strong>
            {question.choices.length > 0 && (
              <p>{question.choices.join(" · ")}</p>
            )}
            <p>
              Ключ ·{" "}
              {question.accepted.join(question.kind === "order" ? " " : " · ")}
            </p>
          </div>
        )}
        <p className="ui-sub">
          Проверьте пример и ключ. В уроке «{lesson.title}» появится скрытый
          блок без подсказки. Ученик увидит его после открытия.
        </p>
        <Message error={error} />
        <div className="ui-form-foot">
          <button
            type="button"
            className="ui-btn ui-soft"
            disabled={busy}
            onClick={() => close()}
          >
            Отмена
          </button>
          <button
            type="button"
            className="ui-btn"
            disabled={!question || busy}
            onClick={add}
          >
            Добавить скрытый блок
          </button>
        </div>
      </div>
    </Modal>,
    document.body,
  );
}

function Suggestions({ room, load }: Props) {
  const { lesson } = room;
  const { state } = useStudio();
  const student = state.students.find((s) => s.id === lesson.student);
  const { data, error, reload } = useRead<{ entries: Suggestion[] }>(
    "mistakes/" + lesson.student + "/lesson/" + lesson.id,
    [lesson.revision, ...room.blocks.map((block) => block.id)].join("/"),
  );
  const [review, show] = useState<Suggestion>();
  const [editing, edit] = useState<{ entry?: Entry }>();
  const [expanded, expand] = useState(false);
  if (
    !student ||
    student.archived ||
    (lesson.status !== "planned" && lesson.status !== "completed")
  )
    return null;
  return (
    <section
      className="cr-panel cr-stack cr-close-stack"
      aria-label="Разминка по ошибкам"
    >
      <div className="cr-between">
        <h2>Разминка по ошибкам</h2>
        <button
          type="button"
          className="cr-button cr-icon"
          aria-label="Обновить список ошибок"
          onClick={reload}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      <Message error={error} />
      {data && data.entries.length > 0 && (
        <p className="cr-muted">К повторению · {data.entries.length}</p>
      )}
      {data?.entries.slice(0, expanded ? undefined : 3).map((entry) => (
        <article className="mistake-entry" key={entry.id}>
          <div>
            <strong>{entry.skill || categories[entry.category]}</strong>
            {entry.due && <> · {dueLabel(entry.due)}</>}
          </div>
          <p>
            {entry.answer}
            {entry.correction && <> → {entry.correction}</>}
          </p>
          {entry.prepared ? (
            <p className="cr-muted">{entry.prepared.prompt}</p>
          ) : (
            <p className="cr-muted">
              Выберите новый пример или проверьте навык устно.
            </p>
          )}
          <div className="cr-row">
            <button
              type="button"
              className="cr-button"
              onClick={() => show(entry)}
            >
              {entry.prepared ? "Проверить задание" : "Выбрать из банка"}
            </button>
            <button
              type="button"
              className="cr-button cr-quiet"
              onClick={() => edit({ entry })}
            >
              Изменить запись
            </button>
          </div>
        </article>
      ))}
      {data && data.entries.length > 3 && (
        <div className="cr-row">
          <button
            type="button"
            className="cr-button cr-quiet"
            aria-expanded={expanded}
            onClick={() => expand(!expanded)}
          >
            {expanded
              ? "Свернуть список"
              : "Ещё ошибок · " + (data.entries.length - 3)}
          </button>
        </div>
      )}
      <div className="cr-row">
        <button type="button" className="cr-button" onClick={() => edit({})}>
          <Plus size={16} />
          Добавить ошибку
        </button>
        <a className="cr-muted" href={"#student/" + student.id}>
          Журнал ошибок
        </a>
      </div>
      {editing && (
        <Edit
          studentId={student.id}
          entry={editing.entry}
          lesson={editing.entry ? undefined : lesson}
          close={() => {
            edit(undefined);
            reload();
          }}
        />
      )}
      {review && (
        <Review
          lesson={lesson}
          entry={review}
          close={(added) => {
            show(undefined);
            reload();
            if (added) load();
          }}
        />
      )}
    </section>
  );
}

export function Warmup(props: Props) {
  const { lesson } = props.room;
  return (
    <Suggestions
      key={[lesson.student, lesson.id, lesson.material_id].join("/")}
      {...props}
    />
  );
}
