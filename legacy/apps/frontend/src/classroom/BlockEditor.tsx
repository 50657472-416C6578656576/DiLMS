import { useUnsavedChanges } from "../navigation";
import { useConfirmChange } from "../ClassConfirm";
import { LessonText, TextTools } from "./LessonText";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { ApiError } from "../api";
import type { Block, Kind } from "../types";
import { ChatGPTDraft, type ExerciseDraft } from "./ChatGPTDraft";
import { FormatEditor, ListeningFile } from "./FormatEditor";
import { usesRows, rowError } from "./formats";
import { prepareVoice } from "./voice";
import {
  kinds,
  isExercise,
  ErrorBox,
  BusyButton,
  useOperation,
  type Command,
} from "./common";
export function BlockEditor({
  block,
  materialId,
  revise = false,
  command,
  close,
}: {
  block?: Block;
  materialId?: number;
  revise?: boolean;
  command: Command;
  close: () => void;
}) {
  const [kind, setKind] = useState<Kind>(block?.kind ?? "text");
  const [options, setOptions] = useState(block?.choices.join("\n") ?? "");
  const [prompt, setPrompt] = useState(block?.prompt ?? "");
  const [hint, setHint] = useState(block?.hint ?? "");
  const [accepted, setAccepted] = useState(block?.accepted?.join("\n") ?? "");
  const [fields, setFields] = useState(() => ({
    choices: block?.choices ?? [],
    accepted: block?.accepted ?? [],
  }));
  const [visible, setVisible] = useState(block?.visible ?? false);
  const [original] = useState({
    materialId,
    id: block?.id,
    hintShown: block?.hint_shown,
    visible: block?.visible,
    version: block?.version,
  });
  const [dirty, setDirty] = useState(false);
  useUnsavedChanges(dirty);
  const stale =
    block &&
    (block.id !== original.id ||
      block.hint_shown !== original.hintShown ||
      block.visible !== original.visible ||
      block.version !== original.version);
  const [minutes, setMinutes] = useState(String(block?.minutes || ""));
  const [imported, setImported] = useState(false);
  const choices = options
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const { busy, run, error } = useOperation();
  const top = useRef<HTMLFormElement>(null);
  useEffect(() => {
    top.current?.scrollIntoView({ block: "nearest" });
  }, []);
  const confirmChange = useConfirmChange();
  async function fill(draft: ExerciseDraft) {
    if (!top.current || block || busy) return false;
    const form = new FormData(top.current);
    const file = form.get("file");
    if (
      (prompt ||
        hint ||
        accepted ||
        options ||
        (usesRows(kind) && fields.choices.length) ||
        form.get("url") ||
        (file instanceof File && file.size)) &&
      !(await confirmChange(
        "Заменить текущие поля блока упражнением из ChatGPT?",
      ))
    )
      return false;
    setKind(draft.kind);
    setPrompt(draft.prompt);
    setOptions(draft.choices.join("\n"));
    setAccepted(draft.accepted.join("\n"));
    setHint(draft.hint);
    setVisible(false);
    setDirty(true);
    setImported(true);
    top.current
      .querySelector<HTMLTextAreaElement>('[name="prompt"]')
      ?.focus({ preventScroll: true });
    return true;
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (stale) return;
    const form = new FormData(e.currentTarget);
    const answers = String(form.get("accepted") ?? "")
      .split("\n")
      .map((answer) => answer.trim())
      .filter(Boolean);
    form.set(
      "choices",
      JSON.stringify(kind === "choice" || kind === "multi" ? choices : []),
    );
    form.set("minutes", minutes || "0");
    if (kind === "multi") {
      answers.splice(0, answers.length, ...form.getAll("correct").map(String));
      form.delete("correct");
    }
    form.set("accepted", JSON.stringify(answers));
    form.set("visible", String(form.has("visible")));
    if (block) {
      form.set("id", String(block.id));
      form.set("previous_visible", String(original.visible));
      if (revise) {
        form.set("version", String(original.version));
        form.set("visible", String(original.visible));
      }
    } else if (original.materialId) {
      form.set("material_id", String(original.materialId));
    }
    const file = form.get("file");
    if (file instanceof File && !file.size) form.delete("file");
    void run(async () => {
      if (usesRows(kind)) {
        const message = rowError(kind, fields);
        if (message) throw new ApiError(400, message);
        const prompts =
          kind === "match"
            ? fields.choices.slice(0, fields.accepted.length)
            : fields.choices;
        form.set("choices", JSON.stringify(prompts));
        form.set("accepted", JSON.stringify(fields.accepted));
      }
      if (
        kind === "listening" &&
        file instanceof File &&
        (file.size || file.name)
      ) {
        try {
          form.set(
            "file",
            await prepareVoice(file, false, 10),
            "listening.wav",
          );
        } catch (e) {
          throw new ApiError(
            400,
            e instanceof Error ? e.message : "Не удалось подготовить запись.",
          );
        }
      } else if (file instanceof File && file.size > 10 * 1024 * 1024)
        throw new ApiError(400, "Максимальный размер файла — 10 МБ.");
      await command(revise ? "revise" : "block", form);
      close();
    });
  }
  return (
    <form
      className="cr-panel cr-stack"
      ref={top}
      inert={busy}
      onSubmit={save}
      onChange={() => setDirty(true)}
    >
      <div className="cr-between">
        <h2>
          {revise
            ? "Новая версия задания"
            : block
              ? "Редактирование блока"
              : "Новый блок"}
        </h2>
        <button
          type="button"
          className="cr-button cr-icon"
          aria-label="Закрыть редактор"
          onClick={close}
          disabled={busy}
        >
          <X size={17} />
        </button>
      </div>
      {revise && (
        <p className="cr-hint">
          Предыдущие ответы и комментарии останутся в истории. Ученик начнёт
          задание заново.
          {block?.homework && " Срок и приоритет домашней работы сохранятся."}
          {block?.adaptive && " Примеры для закрепления останутся прежними."}
        </p>
      )}
      {stale && (
        <p className="cr-alert cr-danger" role="alert">
          Задание изменилось, пока вы его редактировали. Скопируйте правки и
          откройте редактор заново.
        </p>
      )}
      {!block && <ChatGPTDraft fill={fill} disabled={busy} />}
      {imported && (
        <p role="status" className="cr-muted">
          Проверьте задание и ответы перед сохранением. Ученик пока не видит
          этот блок.
        </p>
      )}
      <label>
        Тип блока
        <select
          name="kind"
          value={kind}
          onChange={(e) => {
            const next = e.target.value as Kind;
            setKind(next);
            if (next !== kind) {
              setAccepted("");
              setOptions("");
              setFields({ choices: [], accepted: [] });
            }
          }}
        >
          {Object.entries(kinds)
            .filter(
              ([k]) =>
                !revise ||
                (block?.adaptive
                  ? k === "gap" || k === "choice"
                  : isExercise(k as Kind)),
            )
            .map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
        </select>
      </label>
      {kind === "text" && (
        <TextTools
          area={() =>
            top.current?.querySelector<HTMLTextAreaElement>('[name="prompt"]')
          }
          onChange={setPrompt}
        />
      )}
      <label>
        {kind === "text"
          ? "Текст"
          : kind === "table"
            ? "Название таблицы"
            : kind === "file"
              ? "Подпись к файлу"
              : kind === "link"
                ? "Название ссылки"
                : "Задание"}
        <textarea
          rows={kind === "text" ? 5 : 3}
          name="prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          required={kind !== "file"}
          maxLength={16000}
          placeholder={
            kind === "gap"
              ? "The app doesn’t ___ after the update."
              : kind === "open"
                ? "Напишите короткое сообщение коллеге…"
                : undefined
          }
        />
        {kind === "gap" && (
          <small className="cr-muted">
            Для пропуска используйте три знака подчёркивания ___
          </small>
        )}
      </label>
      {kind === "text" && prompt.trim() && (
        <details>
          <summary>Как увидит ученик</summary>
          <LessonText text={prompt} />
        </details>
      )}
      {kind === "voice" && (
        <small className="cr-muted">
          Ученик сможет прослушать запись до отправки. Длительность ответа
          задаётся в настройках студии. Оценку и комментарий оставляете вы.
        </small>
      )}
      {kind === "link" && (
        <label>
          Ссылка
          <input
            type="url"
            required
            name="url"
            placeholder="https://"
            defaultValue={block?.url}
            maxLength={2048}
            pattern="https://.+"
          />
        </label>
      )}
      {kind === "file" && (
        <label>
          {block?.kind === "file" && block.filename
            ? "Заменить " + block.filename
            : "Прикрепить файл"}
          <input
            type="file"
            name="file"
            accept=".jpg,.jpeg,.png,.webp,.pdf"
            required={block?.kind !== "file" || !block.filename}
          />
          <small className="cr-muted">
            PNG, JPG, WebP или PDF до 10 МБ. Изображения до 25 Мп.
          </small>
        </label>
      )}
      {kind === "listening" && (
        <ListeningFile file={block?.kind === kind ? block.file : undefined} />
      )}
      {usesRows(kind) && (
        <FormatEditor
          kind={kind}
          fields={fields}
          change={(next) => {
            setFields(next);
            setDirty(true);
          }}
        />
      )}
      {(kind === "choice" || kind === "multi") && (
        <>
          {kind === "choice" && !options.trim() && (
            <div className="cr-row">
              <button
                type="button"
                className="cr-button"
                onClick={() => {
                  setOptions("True\nFalse\nNot Given");
                  setAccepted("");
                  setDirty(true);
                }}
              >
                True / False / Not Given
              </button>
            </div>
          )}
          <label>
            Варианты ответа
            <textarea
              value={options}
              onChange={(e) => setOptions(e.target.value)}
              placeholder={"opens\nopen"}
              required
              rows={3}
            />
            <small className="cr-muted">
              Каждый вариант с новой строки, от 2 до 20 разных вариантов.
            </small>
          </label>
          {kind === "multi" ? (
            <fieldset className="cr-selections">
              <legend>Верные варианты</legend>
              {choices.length === 0 ? (
                <small>Введите варианты выше, затем отметьте правильные.</small>
              ) : (
                choices.map((value, i) => (
                  <label className="cr-checkrow" key={i}>
                    <input
                      type="checkbox"
                      name="correct"
                      checked={accepted.split("\n").includes(value)}
                      value={value}
                      onChange={(e) =>
                        setAccepted(
                          choices
                            .filter((v) =>
                              v === value
                                ? e.target.checked
                                : accepted.split("\n").includes(v),
                            )
                            .join("\n"),
                        )
                      }
                    />
                    {value}
                  </label>
                ))
              )}
            </fieldset>
          ) : (
            <label>
              Правильный ответ
              <select
                name="accepted"
                required
                value={accepted}
                onChange={(e) => setAccepted(e.target.value)}
              >
                <option value="">Выберите вариант</option>
                {choices.map((v, i) => (
                  <option key={i} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
      {kind === "order" && (
        <label>
          Части в правильном порядке
          <textarea
            name="accepted"
            required
            rows={5}
            value={accepted}
            onChange={(e) => setAccepted(e.target.value)}
            placeholder={"I\nwould like\na cup of tea."}
          />
          <small className="cr-muted">
            По одной части на строку. Ученик увидит их в случайном порядке.
            Подойдут и целые предложения.
          </small>
        </label>
      )}
      {(kind === "gap" || kind === "fix") && (
        <label>
          Правильные ответы
          <textarea
            name="accepted"
            value={accepted}
            onChange={(e) => setAccepted(e.target.value)}
            required
            rows={2}
          />
          <small className="cr-muted">
            Каждый допустимый ответ с новой строки. Регистр и лишние пробелы не
            учитываются.
          </small>
        </label>
      )}
      {isExercise(kind) && (
        <label>
          Подсказка
          <textarea
            name="hint"
            value={hint}
            onChange={(e) => setHint(e.target.value)}
            rows={2}
            maxLength={3000}
            placeholder="Необязательно"
          />
        </label>
      )}
      {isExercise(kind) && (
        <label>
          Навык или тема
          <input
            name="skill"
            maxLength={80}
            defaultValue={block?.skill ?? ""}
            placeholder="Past Simple, лексика, письмо…"
          />
          <small className="cr-muted">
            Для журнала ошибок и сравнения работ.
          </small>
        </label>
      )}
      <label>
        Минут на блок
        <input
          type="number"
          min={0}
          max={120}
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          placeholder="Без оценки времени"
        />
      </label>
      {!revise && (
        <label className="cr-checkrow">
          <input
            type="checkbox"
            name="visible"
            checked={visible}
            onChange={(e) => setVisible(e.target.checked)}
          />
          Сразу открыть ученику
        </label>
      )}
      <ErrorBox message={error} />
      <div className="cr-row">
        <BusyButton
          busy={busy}
          disabled={!!stale}
          label={
            revise
              ? "Создать новую версию"
              : block
                ? "Сохранить изменения"
                : "Добавить блок"
          }
        />
        <button
          type="button"
          className="cr-button"
          disabled={busy}
          onClick={close}
        >
          Отмена
        </button>
      </div>
    </form>
  );
}
