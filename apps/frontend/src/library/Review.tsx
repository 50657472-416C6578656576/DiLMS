import { useConfirmChange } from "../ClassConfirm";
import { useState } from "react";
import { BookPlus, Copy, Pencil, Trash2 } from "lucide-react";
import { kinds, useOperation } from "../classroom/common";
import { LessonText } from "../classroom/LessonText";
import { LessonTable } from "../classroom/FormatMaterial";
import { formatted } from "../classroom/formats";
import "../classroom/materials.css";
import {
  dateLabel,
  dayKey,
  localTime,
  Message,
  Modal,
  sortedLessons,
  studentOption,
  useStudio,
} from "../studio";
import type { Lesson } from "../types";
import type { Editing } from "./Editor";
import {
  itemRef,
  lessonRef,
  useWrite,
  type Item,
  type Selection,
} from "./shared";

export type ReviewProps = {
  lesson?: Lesson;
  close: () => void;
  edit: (editing: Editing) => void;
  applied: () => void;
  deleted: () => void;
};

type Props = ReviewProps & { item?: Item; selection: Selection };

export function Review({
  lesson,
  close,
  edit,
  applied,
  deleted,
  item,
  selection,
}: Props) {
  const { state } = useStudio();
  const { source, blocks } = selection;
  const [selected, setSelected] = useState(() =>
    blocks.map(() => !!item || blocks.length === 1),
  );
  const [student, chooseStudent] = useState(lesson?.student);
  const [target, chooseTarget] = useState(lesson);
  const [reviewed, review] = useState(false);
  const { busy, error, run } = useOperation();
  const write = useWrite();
  const students = state.students.filter((s) => !s.archived);
  const lessons = sortedLessons(
    state.lessons.filter(
      (l) =>
        l.student === student &&
        (l.status === "planned" || l.status === "completed") &&
        l.material_id,
    ),
  );
  const targetValid =
    target &&
    students.some((s) => s.id === student) &&
    lessons.some(
      (l) =>
        l.id === target.id &&
        l.material_id === target.material_id &&
        l.revision === target.revision,
    );
  const selectedBlocks = blocks.filter((_, i) => selected[i]);
  const indices = source.indices.filter((_, i) => selected[i]);
  const chosen = { source: { ...source, indices }, blocks: selectedBlocks };
  const valid = indices.length > 0 && indices.length <= 50;
  const all = indices.length === blocks.length;
  const zone = state.me.timezone;
  function label(l: Lesson) {
    return (
      dateLabel(dayKey(l.start, zone), {
        day: "numeric",
        month: "short",
        year: "numeric",
      }) +
      " · " +
      localTime(l.start, zone) +
      " · " +
      l.title
    );
  }
  function select(next: boolean[]) {
    setSelected(next);
    review(false);
  }
  const confirmChange = useConfirmChange();
  async function remove(entry: Item) {
    if (
      !(await confirmChange(
        "Удалить материал «" +
          entry.title +
          "» из библиотеки? Копии в уроках сохранятся.",
      ))
    )
      return;
    void run(async () => {
      await write("delete", itemRef(entry));
      deleted();
    });
  }
  function apply() {
    if (!valid || !target || !targetValid || !reviewed) return;
    void run(async () => {
      await write("apply", {
        ...lessonRef(target),
        source: chosen.source,
        confirmed: selectedBlocks,
      });
      applied();
    });
  }
  return (
    <Modal
      title={
        item?.title ??
        (blocks.length === 1 ? "Копирование блока" : "Блоки урока")
      }
      onClose={() => {
        if (!busy) close();
      }}
    >
      <div className="ui-form lib-dialog">
        {item ? (
          <div className="ui-between">
            <button
              type="button"
              className="ui-link"
              disabled={busy}
              onClick={() => edit({ item })}
            >
              <Pencil />
              Изменить
            </button>
            <button
              type="button"
              className="ui-link lib-delete"
              disabled={busy}
              onClick={() => remove(item)}
            >
              <Trash2 />
              Удалить материал
            </button>
          </div>
        ) : (
          <p className="ui-sub">
            Файлы, ссылки и аудирование добавьте в новый урок отдельно. Ответы
            учеников, записи голоса, заметки и сроки не копируются.
          </p>
        )}
        {!blocks.length ? (
          <p>В этом уроке нет блоков, которые можно скопировать.</p>
        ) : (
          <fieldset disabled={busy} className="ui-form">
            <div className="ui-between">
              <strong>
                Выбрано {indices.length} из {blocks.length}
              </strong>
              {blocks.length > 1 && (
                <button
                  className="ui-link"
                  type="button"
                  onClick={() => select(blocks.map(() => !all))}
                >
                  {all ? "Снять выбор" : "Выбрать всё"}
                </button>
              )}
            </div>
            {blocks.map((block, i) => (
              <div className="lib-block lib-preview" key={i}>
                <label className="ui-check">
                  <input
                    type="checkbox"
                    checked={selected[i]}
                    onChange={() =>
                      select(selected.map((v, k) => (k === i ? !v : v)))
                    }
                  />
                  {i + 1}. {kinds[block.kind]}
                  {block.minutes ? " · " + block.minutes + " мин" : ""}
                </label>
                {block.kind === "table" ? (
                  <LessonTable prompt={block.prompt} choices={block.choices} />
                ) : block.kind === "text" ? (
                  <LessonText text={block.prompt} />
                ) : (
                  <p>{block.prompt}</p>
                )}
                {block.kind !== "table" &&
                  block.kind !== "match" &&
                  !!block.choices.length && (
                    <p>
                      <b>Варианты</b> · {block.choices.join(" · ")}
                    </p>
                  )}
                {!!block.accepted.length && (
                  <p className="lib-key">
                    <b>{block.kind === "order" ? "Верный порядок" : "Ключ"}</b>{" "}
                    ·{" "}
                    {block.kind === "match"
                      ? formatted(
                          "match",
                          JSON.stringify(block.accepted),
                          block.choices,
                        )
                      : block.accepted.join(" · ")}
                  </p>
                )}
                {block.skill && (
                  <p>
                    <b>Навык или тема</b> · {block.skill}
                  </p>
                )}
                {block.hint && (
                  <p>
                    <b>Подсказка</b> · {block.hint}
                  </p>
                )}
              </div>
            ))}
            {!valid && <p className="ui-sub">Выберите от 1 до 50 блоков.</p>}
            {!item && (
              <button
                type="button"
                className="ui-btn ui-soft"
                disabled={!valid}
                onClick={() => edit({ selection: chosen })}
              >
                <BookPlus />
                Сохранить в библиотеку
              </button>
            )}
            <h3>Добавить в урок</h3>
            <label>
              Ученик
              <select
                value={student ?? ""}
                onChange={(e) => {
                  chooseStudent(Number(e.target.value));
                  chooseTarget(undefined);
                  review(false);
                }}
              >
                <option value="" disabled>
                  Выберите ученика
                </option>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {studentOption(state, s)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Занятие
              <select
                disabled={!lessons.length}
                value={targetValid ? target?.id : ""}
                onChange={(e) => {
                  chooseTarget(
                    lessons.find((l) => l.id === Number(e.target.value)),
                  );
                  review(false);
                }}
              >
                <option value="" disabled>
                  {student && !lessons.length
                    ? "Нет подходящих занятий"
                    : "Выберите занятие"}
                </option>
                {lessons.map((l) => (
                  <option key={l.id} value={l.id}>
                    {label(l)}
                  </option>
                ))}
              </select>
            </label>
            {target && !targetValid && (
              <Message error="Занятие изменилось. Выберите его заново." />
            )}
            {target && targetValid && (
              <p className="ui-sub">
                {studentOption(state, target.student, target)} · {label(target)}
              </p>
            )}
            <label className="ui-check ui-private">
              <input
                type="checkbox"
                checked={reviewed}
                disabled={!valid || !targetValid}
                onChange={(e) => review(e.target.checked)}
              />
              Текст и получатель проверены, чужих личных данных нет
            </label>
            <p className="ui-sub">
              Блоки появятся в конце урока. Ученик увидит их, когда вы откроете
              каждый блок.
            </p>
            <Message error={error} />
            <button
              className="ui-btn"
              type="button"
              disabled={!reviewed || !targetValid || !valid}
              onClick={apply}
            >
              <Copy />
              {busy ? "Выполняем…" : "Добавить в урок"}
            </button>
          </fieldset>
        )}
      </div>
    </Modal>
  );
}
