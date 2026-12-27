import { useConfirmChange } from "../ClassConfirm";
import { useState } from "react";
import { ApiError } from "../api";
import { FormatEditor } from "../classroom/FormatEditor";
import { isExercise } from "../classroom/common";
import { rowError, usesRows } from "../classroom/formats";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useUnsavedChanges } from "../navigation";
import { Message, Modal, useSubmit } from "../studio";
import {
  categories,
  itemRef,
  levels,
  types,
  useWrite,
  type Content,
  type Item,
  type Selection,
} from "./shared";

export type Editing = { item?: Item; selection?: Selection };
type Props = Editing & { close: () => void; saved: () => void };

function blank(): Content {
  return {
    kind: "text",
    prompt: "",
    hint: "",
    minutes: 0,
    choices: [],
    accepted: [],
  };
}

function clean(block: Content, index: number) {
  if (usesRows(block.kind)) {
    const message = rowError(block.kind, block);
    if (message) throw new ApiError(400, `Блок ${index + 1}. ${message}`);
  }
  const values = (lines: string[]) =>
    lines.map((line) => line.trim()).filter(Boolean);
  // For an edited ordering task the server shuffles a fresh set of choices.
  return {
    ...block,
    choices: values(block.choices),
    accepted: values(block.accepted),
  };
}

function Fields({
  block,
  change,
}: {
  block: Content;
  change: (patch: Partial<Content>) => void;
}) {
  const { kind, choices, accepted } = block;
  return (
    <>
      <div className="ui-pair">
        <label>
          Тип блока
          <select
            value={kind}
            onChange={(e) =>
              change({
                kind: e.target.value as Content["kind"],
                ...(e.target.value === "table" ? { hint: "", skill: "" } : {}),
                choices: [],
                accepted: [],
              })
            }
          >
            {types.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Время, мин
          <input
            type="number"
            min={0}
            max={120}
            value={block.minutes || ""}
            placeholder="Не задано"
            onChange={(e) => change({ minutes: Number(e.target.value) })}
          />
        </label>
      </div>
      <label>
        {kind === "text"
          ? "Текст"
          : kind === "table"
            ? "Название таблицы"
            : "Задание"}
        <textarea
          required
          rows={3}
          maxLength={16000}
          value={block.prompt}
          onChange={(e) => change({ prompt: e.target.value })}
        />
        {kind === "gap" && (
          <small>Отметьте пропуск тремя знаками подчёркивания ___</small>
        )}
      </label>
      {usesRows(kind) && (
        <FormatEditor kind={kind} fields={block} change={change} />
      )}
      {kind === "choice" && !choices.join("").trim() && (
        <button
          type="button"
          className="ui-btn ui-soft"
          onClick={() =>
            change({ choices: ["True", "False", "Not Given"], accepted: [] })
          }
        >
          True / False / Not Given
        </button>
      )}
      {(kind === "choice" || kind === "multi") && (
        <label>
          Варианты ответа
          <textarea
            required
            rows={3}
            value={choices.join("\n")}
            onChange={(e) => change({ choices: e.target.value.split("\n") })}
          />
          <small>От 2 до 20 вариантов, каждый с новой строки.</small>
        </label>
      )}
      {kind === "choice" && (
        <label>
          Правильный ответ
          <select
            required
            value={accepted[0] ?? ""}
            onChange={(e) => change({ accepted: [e.target.value] })}
          >
            <option value="">Выберите вариант</option>
            {choices
              .map((v) => v.trim())
              .filter(Boolean)
              .map((v, i) => (
                <option key={i}>{v}</option>
              ))}
          </select>
        </label>
      )}
      {["multi", "fix", "gap", "order"].includes(kind) && (
        <label>
          {kind === "order"
            ? "Части в правильном порядке"
            : "Правильные ответы"}
          <textarea
            required
            rows={3}
            value={accepted.join("\n")}
            onChange={(e) =>
              change({
                accepted: e.target.value.split("\n"),
                ...(kind === "order" ? { choices: [] } : {}),
              })
            }
          />
          <small>
            {kind === "order"
              ? "Каждую часть с новой строки. Ученик увидит их в другом порядке."
              : kind === "multi"
                ? "Укажите верные варианты из списка, каждый с новой строки."
                : "Каждый допустимый ответ с новой строки."}
          </small>
        </label>
      )}
      {(isExercise(kind) || block.skill) && (
        <label>
          Навык или тема
          <input
            value={block.skill ?? ""}
            maxLength={80}
            onChange={(e) => change({ skill: e.target.value })}
          />
        </label>
      )}
      {(isExercise(kind) || block.hint) && (
        <label>
          Подсказка
          <textarea
            rows={2}
            maxLength={3000}
            value={block.hint}
            onChange={(e) => change({ hint: e.target.value })}
          />
        </label>
      )}
    </>
  );
}

export function Editor({ item, selection, close, saved }: Props) {
  const [blocks, setBlocks] = useState(
    item?.blocks ?? selection?.blocks ?? [blank()],
  );
  const [dirty, setDirty] = useState(false);
  const [reviewed, review] = useState(false);
  useUnsavedChanges(dirty);
  const write = useWrite();
  const { busy, error, submit, clearError } = useSubmit(async (form) => {
    await write("save", {
      ...(item ? itemRef(item) : {}),
      ...(selection ? { source: selection.source } : {}),
      category: form.get("category"),
      title: form.get("title"),
      level: form.get("level"),
      folder: form.get("folder"),
      tags: String(form.get("tags"))
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
      blocks: blocks.map(clean),
      reviewed,
    });
    saved();
  });
  const confirmChange = useConfirmChange();
  const cancel = async () => {
    if (
      !busy &&
      (!dirty || (await confirmChange("Закрыть без сохранения изменений?")))
    )
      close();
  };
  function changed() {
    setDirty(true);
    review(false);
    clearError();
  }
  function update(next: Content[]) {
    changed();
    setBlocks(next);
  }
  function move(i: number, to: number) {
    const next = [...blocks];
    [next[i], next[to]] = [next[to], next[i]];
    update(next);
  }
  return (
    <Modal
      title={item ? "Редактирование материала" : "Новый материал"}
      onClose={cancel}
    >
      <form className="ui-form lib-dialog" onSubmit={submit}>
        <fieldset className="ui-form" disabled={busy} onChange={changed}>
          <label>
            Название
            <input
              required
              name="title"
              maxLength={240}
              placeholder="Например, заказ в кафе"
              defaultValue={item?.title}
            />
          </label>
          <div className="ui-pair">
            <label>
              Раздел
              <select
                name="category"
                defaultValue={
                  item?.category ??
                  (blocks.length === 1 && isExercise(blocks[0].kind)
                    ? "exercise"
                    : "lesson")
                }
              >
                {Object.entries(categories).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Уровень
              <select name="level" defaultValue={item?.level}>
                <option value="">Любой уровень</option>
                {levels.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="ui-pair">
            <label>
              Папка
              <input
                name="folder"
                maxLength={80}
                defaultValue={item?.folder}
                placeholder="Разговорная речь"
              />
            </label>
            <label>
              Теги через запятую
              <input
                name="tags"
                defaultValue={item?.tags.join(", ")}
                placeholder="Путешествия, диалог"
              />
            </label>
          </div>
          {blocks.map((block, i) => (
            <section className="lib-block ui-form" key={i}>
              <div className="ui-between">
                <h3>Блок {i + 1}</h3>
                <div className="ui-row">
                  <button
                    type="button"
                    className="ui-icon"
                    disabled={!i}
                    aria-label={"Переместить блок " + (i + 1) + " выше"}
                    onClick={() => move(i, i - 1)}
                  >
                    <ArrowUp />
                  </button>
                  <button
                    type="button"
                    className="ui-icon"
                    disabled={i === blocks.length - 1}
                    aria-label={"Переместить блок " + (i + 1) + " ниже"}
                    onClick={() => move(i, i + 1)}
                  >
                    <ArrowDown />
                  </button>
                  <button
                    type="button"
                    className="ui-icon"
                    disabled={blocks.length === 1}
                    aria-label={"Убрать блок " + (i + 1)}
                    onClick={() => update(blocks.filter((_, k) => k !== i))}
                  >
                    <Trash2 />
                  </button>
                </div>
              </div>
              <Fields
                block={block}
                change={(patch) =>
                  update(
                    blocks.map((b, k) => (k === i ? { ...b, ...patch } : b)),
                  )
                }
              />
            </section>
          ))}
          {blocks.length < 50 && (
            <button
              className="ui-btn ui-soft"
              type="button"
              onClick={() => update([...blocks, blank()])}
            >
              <Plus />
              Добавить блок
            </button>
          )}
        </fieldset>
        <label className="ui-check ui-private">
          <input
            type="checkbox"
            required
            disabled={busy}
            checked={reviewed}
            onChange={(e) => review(e.target.checked)}
          />
          Текст проверен, имён и личных данных в материале нет
        </label>
        <Message error={error} />
        <div className="ui-form-foot">
          <button
            type="button"
            className="ui-btn ui-soft"
            disabled={busy}
            onClick={cancel}
          >
            Отмена
          </button>
          <button className="ui-btn" type="submit" disabled={!reviewed || busy}>
            {busy
              ? "Сохраняем…"
              : item
                ? "Сохранить изменения"
                : "Сохранить в библиотеку"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
