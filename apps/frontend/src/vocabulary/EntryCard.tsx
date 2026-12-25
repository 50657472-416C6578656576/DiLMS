import { BookOpen, Check, Pencil, Plus, Tag, Trash2 } from "lucide-react";
import { Message, useSubmit } from "../studio";
import type { Lesson } from "../types";
import {
  DefinitionField,
  ExampleFields,
  WordFields,
  examplesData,
  wordData,
} from "./Fields";
import type {
  Action,
  Draft,
  Editor,
  Entry,
  useVocabulary,
} from "./useVocabulary";

type Props = {
  entry: Entry;
  teacher: boolean;
  lesson?: Lesson;
  editor?: Editor;
  missing: boolean;
  archived: boolean;
  busy: boolean;
  searching: boolean;
  change: (editor?: Editor) => void;
  save: ReturnType<typeof useVocabulary>["save"];
};

export function Examples({ values, all }: { values: string[]; all?: boolean }) {
  const limit = all ? values.length : 2;
  return (
    <div className="voc-quotes" lang="en">
      {values.slice(0, limit).map((text, i) => (
        <p key={i}>{text}</p>
      ))}
      {values.length > limit && (
        <details>
          <summary lang="ru">Ещё примеры · {values.length - limit}</summary>
          {values.slice(limit).map((text, i) => (
            <p key={i}>{text}</p>
          ))}
        </details>
      )}
    </div>
  );
}

export function Definition({ value }: { value: string }) {
  return (
    <div className="voc-definition">
      <span className="ui-detail" lang="ru">
        Определение
      </span>
      <p lang="en">{value}</p>
    </div>
  );
}

function EditForm({
  entry,
  editor,
  busy,
  change,
  save,
  missing,
  archived,
  teacher,
}: Props & { editor: Editor }) {
  const { action, original, draft } = editor;
  const stale = entry.revision !== original.revision;
  const examples = examplesData(draft);
  const definition = draft.definition?.trim() ?? "";
  const definitionEdited = definition !== (original.definition ?? "");
  const definitionSaved =
    action === "definition" &&
    stale &&
    definitionEdited &&
    definition === entry.definition &&
    entry.term === original.term &&
    entry.translation === original.translation;
  const examplesChanged =
    action === "examples" &&
    JSON.stringify(entry.examples) !== JSON.stringify(original.examples);
  // Only an append has an unambiguous merge since examples have no stable IDs.
  const appended = entry.examples
    .slice(original.examples.length)
    .filter((text) => !examples.includes(text));
  const canMerge =
    examplesChanged &&
    original.examples.every((text, i) => entry.examples[i] === text) &&
    examples.length + appended.length <= 20;
  const canSave =
    !archived &&
    !missing &&
    !stale &&
    !busy &&
    (action === "edit"
      ? !!draft.term.trim()
      : action === "examples"
        ? examples.length > 0 || original.examples.length > 0
        : action === "definition"
          ? definitionEdited
          : !entry.examples.length && !entry.definition);
  const form = useSubmit(async () => {
    if (!canSave) return;
    await save(action, {
      id: original.id,
      revision: original.revision,
      ...(action === "edit"
        ? wordData(draft)
        : action === "examples"
          ? { examples }
          : action === "definition"
            ? { definition }
            : {}),
    });
    change();
  });
  function update(next: Draft) {
    form.clearError();
    change({ ...editor, draft: next });
  }
  function keepChanges() {
    // Keep only the user's edits. Do not write old values over unrelated changes.
    const next = { ...draft };
    for (const key of ["term", "translation", "topic"] as const) {
      if (draft[key] === original[key]) next[key] = entry[key];
    }
    if (canMerge) next.examples = [...examples, ...appended];
    if (action === "definition" && !definitionEdited)
      next.definition = entry.definition ?? "";
    form.clearError();
    change({ ...editor, original: entry, draft: next });
  }
  return (
    <form
      className="ui-form voc-edit"
      onSubmit={form.submit}
      autoComplete="off"
    >
      <fieldset disabled={busy}>
        {action === "edit" ? (
          <WordFields draft={draft} update={update} focus readOnly={archived} />
        ) : action === "examples" ? (
          <ExampleFields
            draft={draft}
            update={update}
            focus
            readOnly={archived}
          />
        ) : action === "definition" ? (
          <DefinitionField
            draft={draft}
            update={update}
            teacher={teacher}
            readOnly={archived}
          />
        ) : (
          !missing && <p>Удалить слово «{original.term}» из словаря?</p>
        )}
      </fieldset>
      {missing ? (
        <p role="alert" className="ui-error">
          Запись удалили или скрыли. Скопируйте свой текст перед закрытием.
        </p>
      ) : definitionSaved ? (
        <p role="status">Это определение уже сохранено.</p>
      ) : stale ? (
        <div className="voc-conflict" role="alert">
          <strong>Запись изменилась в другом окне.</strong>
          {entry.visible_to_student && !original.visible_to_student && (
            <p>
              Урок опубликован. Ученик увидит ваши изменения после сохранения.
            </p>
          )}
          {action === "remove" ? (
            <p>Отмените удаление и проверьте новую версию.</p>
          ) : (
            <>
              <p>Сейчас сохранено</p>
              <p>
                {[entry.term, entry.translation, entry.topic]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {entry.definition ? (
                <Definition value={entry.definition} />
              ) : action === "definition" ? (
                <p>Определения пока нет.</p>
              ) : null}
              {action === "definition" &&
                definitionEdited &&
                (entry.definition ?? "") !== (original.definition ?? "") &&
                (entry.definition ?? "") !== definition && (
                  <p>
                    Определение изменилось в другом окне. При сохранении ваш
                    текст заменит его. Перенесите в форму всё, что хотите
                    оставить.
                  </p>
                )}
              {(action === "examples" || entry.examples.length > 0) &&
                (entry.examples.length ? (
                  <Examples values={entry.examples} all />
                ) : (
                  <p>Примеров пока нет.</p>
                ))}
              {examplesChanged && (
                <p>
                  {canMerge
                    ? "Новые примеры из другого окна добавятся к вашему тексту. Проверьте список перед сохранением."
                    : "При сохранении ваш список целиком заменит примеры из другого окна. Сначала перенесите в форму всё, что хотите оставить."}
                </p>
              )}
              <button type="button" className="ui-link" onClick={keepChanges}>
                Продолжить с моим текстом
              </button>
            </>
          )}
        </div>
      ) : (
        <Message error={form.error} />
      )}
      {action === "examples" &&
        !examples.length &&
        original.examples.length > 0 && (
          <p className="ui-sub">При сохранении все примеры будут удалены.</p>
        )}
      {!definitionSaved &&
        action === "definition" &&
        !definition &&
        original.definition && (
          <p className="ui-sub">При сохранении определение будет удалено.</p>
        )}
      <div className="ui-row">
        <button
          type="submit"
          className={"ui-btn" + (action === "remove" ? " voc-danger" : "")}
          disabled={!canSave}
        >
          {action === "remove" ? <Trash2 aria-hidden /> : <Check aria-hidden />}
          {action === "remove"
            ? "Удалить"
            : action === "examples"
              ? "Сохранить примеры"
              : action === "definition"
                ? "Сохранить определение"
                : "Сохранить изменения"}
        </button>
        <button
          type="button"
          className="ui-link"
          disabled={busy}
          onClick={() => change()}
        >
          {definitionSaved ? "Закрыть" : "Отмена"}
        </button>
      </div>
    </form>
  );
}

export default function EntryCard(props: Props) {
  const { entry, teacher, lesson, busy, editor, change, searching } = props;
  const mine = entry.author === (teacher ? "teacher" : "student");
  function start(action: Action) {
    change({
      action,
      original: entry,
      draft: {
        ...wordData(entry),
        definition: entry.definition ?? "",
        examples:
          action === "examples" && !entry.examples.length
            ? [""]
            : entry.examples,
      },
    });
  }
  return (
    <article
      className="voc-entry"
      aria-label={props.missing ? "Несохранённая правка" : entry.term}
    >
      {!props.missing && (
        <div className="voc-info">
          <div className="voc-head">
            <h3 lang="en">{entry.term}</h3>
            {!editor && !props.archived && (teacher || mine) && (
              <div className="ui-editors">
                <button
                  type="button"
                  className="ui-icon"
                  disabled={busy}
                  aria-label="Изменить слово"
                  title="Изменить слово"
                  onClick={() => start("edit")}
                >
                  <Pencil aria-hidden />
                </button>
                {mine && !entry.examples.length && !entry.definition && (
                  <button
                    type="button"
                    className="ui-icon"
                    disabled={busy}
                    aria-label="Удалить слово"
                    title="Удалить слово"
                    onClick={() => start("remove")}
                  >
                    <Trash2 aria-hidden />
                  </button>
                )}
              </div>
            )}
          </div>
          {entry.translation && (
            <p className="voc-translation">{entry.translation}</p>
          )}
          <div className="voc-meta">
            {entry.topic && (
              <span>
                <Tag aria-hidden />
                {entry.topic}
              </span>
            )}
            {lesson && (
              <span>
                <BookOpen aria-hidden />
                {lesson.title}
              </span>
            )}
            {teacher && !entry.visible_to_student && (
              <span className="voc-private">Скрыто до публикации</span>
            )}
            <span>
              {mine
                ? "Моя запись"
                : teacher
                  ? "Запись ученика"
                  : "От преподавателя"}
            </span>
          </div>
        </div>
      )}
      {editor ? (
        <EditForm {...props} editor={editor} />
      ) : (
        <div className="voc-practice">
          {entry.definition && <Definition value={entry.definition} />}
          {entry.examples.length > 0 && (
            <Examples values={entry.examples} all={searching} />
          )}
          {teacher && !entry.examples.length && !entry.definition && (
            <span className="ui-sub">Пока без примеров</span>
          )}
          {!props.archived && (
            <div className="ui-row voc-practice-actions">
              {!teacher && (
                <button
                  type="button"
                  className="ui-link"
                  disabled={busy}
                  onClick={() => start("examples")}
                >
                  {entry.examples.length ? (
                    <Pencil aria-hidden />
                  ) : (
                    <Plus aria-hidden />
                  )}
                  {entry.examples.length
                    ? "Изменить примеры"
                    : "Добавить пример"}
                </button>
              )}
              <button
                type="button"
                className="ui-link"
                disabled={busy}
                onClick={() => start("definition")}
              >
                {entry.definition ? (
                  <Pencil aria-hidden />
                ) : (
                  <Plus aria-hidden />
                )}
                {entry.definition
                  ? "Изменить определение"
                  : "Добавить определение"}
              </button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
