import { useState } from "react";
import { Archive, BookOpen, Check, Pencil, Plus, Tag } from "lucide-react";
import { api, ApiError } from "../api";
import { SaveForLater } from "../bookmarks";
import { errorText, Message, useSubmit } from "../studio";
import type { Lesson } from "../types";
import Pronounce from "./Pronounce";
import WordGuide from "./WordGuide";
import {
  AliasField,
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
  studentId: number;
  entry: Entry;
  teacher: boolean;
  lesson?: Lesson;
  onCurrentLesson?: () => void;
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

type Version = {
  id: number;
  replaced_at: string;
  by_teacher: boolean;
  examples: string[];
};

function ExampleHistory({
  studentId,
  entry,
}: Pick<Props, "studentId" | "entry">) {
  const [versions, setVersions] = useState<Version[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [more, setMore] = useState(true);
  async function load() {
    if (busy || !more) return;
    setBusy(true);
    setError("");
    try {
      const before = versions.at(-1)?.id ?? 0;
      const result = await api<{ versions: Version[]; more: boolean }>(
        `vocabulary/${studentId}/examples-history/${entry.id}/${before}`,
      );
      setVersions([...versions, ...result.versions]);
      setMore(result.more);
    } catch (e) {
      if (e instanceof ApiError && [401, 403, 404].includes(e.status))
        setVersions([]);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="voc-example-history"
      onToggle={(e) => {
        if (e.currentTarget.open && !versions.length) void load();
      }}
    >
      <summary>История примеров</summary>
      {versions.map((version) => (
        <div key={version.id}>
          <div className="ui-sub">
            {version.by_teacher ? "Преподаватель" : "Ученик"} · до правки{" "}
            <time dateTime={version.replaced_at}>
              {new Date(version.replaced_at).toLocaleString("ru-RU", {
                dateStyle: "short",
                timeStyle: "short",
              })}
            </time>
          </div>
          <Examples values={version.examples} all />
        </div>
      ))}
      <Message error={error} />
      {busy ? (
        <p role="status">Загружаем историю…</p>
      ) : (
        more && (
          <button type="button" className="ui-link" onClick={() => void load()}>
            {error ? "Повторить загрузку" : "Показать ещё"}
          </button>
        )
      )}
    </details>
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
  const aliasesEdited =
    JSON.stringify(wordData(draft).aliases) !==
    JSON.stringify(original.aliases ?? []);
  const examplesEdited =
    JSON.stringify(examples) !== JSON.stringify(original.examples);
  const definition = draft.definition?.trim() ?? "";
  const definitionEdited = definition !== (original.definition ?? "");
  // The write may have succeeded even if its response was lost on the way back.
  const alreadySaved =
    stale &&
    entry.term === original.term &&
    entry.translation === original.translation &&
    ((action === "definition" &&
      definitionEdited &&
      definition === entry.definition) ||
      (action === "examples" &&
        examplesEdited &&
        JSON.stringify(examples) === JSON.stringify(entry.examples)));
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
        ? examplesEdited
        : action === "definition"
          ? definitionEdited
          : action === "remove");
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
    if (!aliasesEdited) next.aliases = entry.aliases;
    if (!examplesEdited) next.examples = entry.examples;
    else if (canMerge) next.examples = [...examples, ...appended];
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
          <>
            <WordFields
              draft={draft}
              update={update}
              focus
              readOnly={archived}
            />
            <AliasField draft={draft} update={update} readOnly={archived} />
          </>
        ) : action === "examples" ? (
          <ExampleFields
            teacher={teacher}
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
          !missing && (
            <p>
              Убрать слово «{original.term}» из словаря и тренировок? В разделе
              «Архив слов» его можно восстановить с примерами и прогрессом.
            </p>
          )
        )}
      </fieldset>
      {missing ? (
        <p role="alert" className="ui-error">
          Запись перенесли в архив или скрыли. Скопируйте свой текст перед
          закрытием.
        </p>
      ) : alreadySaved ? (
        <p role="status">
          {action === "examples"
            ? "Примеры уже сохранены."
            : "Это определение уже сохранено."}
        </p>
      ) : stale ? (
        <div className="voc-conflict" role="alert">
          <strong>Запись изменилась в другом окне.</strong>
          {entry.visible_to_student && !original.visible_to_student && (
            <p>
              Урок опубликован. Ученик увидит ваши изменения после сохранения.
            </p>
          )}
          {action === "remove" ? (
            <p>Отмените перенос в архив и проверьте новую версию.</p>
          ) : (
            <>
              <p>Сейчас сохранено</p>
              <p>
                {[entry.term, entry.translation, entry.topic]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {!!entry.aliases?.length && (
                <p lang="en">{entry.aliases.join(" · ")}</p>
              )}
              {action === "edit" &&
                aliasesEdited &&
                JSON.stringify(entry.aliases) !==
                  JSON.stringify(original.aliases) && (
                  <p>
                    Варианты ответа изменились. Ваш список заменит их при
                    сохранении.
                  </p>
                )}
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
              {examplesChanged && examplesEdited && (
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
      {!alreadySaved &&
        action === "examples" &&
        !examples.length &&
        original.examples.length > 0 && (
          <p className="ui-sub">
            После сохранения прежние примеры останутся в истории.
          </p>
        )}
      {!alreadySaved &&
        action === "definition" &&
        !definition &&
        original.definition && (
          <p className="ui-sub">При сохранении определение будет удалено.</p>
        )}
      <div className="ui-row">
        <button type="submit" className="ui-btn" disabled={!canSave}>
          {action === "remove" ? (
            <Archive aria-hidden />
          ) : (
            <Check aria-hidden />
          )}
          {action === "remove"
            ? "Убрать в архив"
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
          {alreadySaved ? "Закрыть" : "Отмена"}
        </button>
      </div>
    </form>
  );
}

export default function EntryCard(props: Props) {
  const { entry, studentId, teacher, lesson, busy, editor, change, searching } =
    props;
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
      data-entry-id={entry.id}
      tabIndex={-1}
      aria-label={props.missing ? "Несохранённая правка" : entry.term}
    >
      {!props.missing && (
        <div className="voc-info">
          <div className="voc-head">
            <div className="voc-spoken">
              <h3 lang="en">{entry.term}</h3>
              {editor?.action !== "edit" && <Pronounce term={entry.term} />}
            </div>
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
                <button
                  type="button"
                  className="ui-icon"
                  disabled={busy}
                  aria-label="В архив"
                  title="В архив"
                  onClick={() => start("remove")}
                >
                  <Archive aria-hidden />
                </button>
              </div>
            )}
          </div>
          {entry.translation && (
            <p className="voc-translation">{entry.translation}</p>
          )}
          {!!entry.aliases?.length && (
            <p className="ui-sub voc-aliases">
              Также принимается ·{" "}
              <span lang="en">{entry.aliases.join(" · ")}</span>
            </p>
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
                {props.onCurrentLesson ? (
                  <button
                    type="button"
                    className="ui-link"
                    onClick={props.onCurrentLesson}
                  >
                    К уроку · {lesson.title}
                  </button>
                ) : (
                  <a className="ui-link" href={"#lesson/" + lesson.id}>
                    К уроку · {lesson.title}
                  </a>
                )}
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
          {editor?.action !== "edit" && <WordGuide term={entry.term} />}
        </div>
      )}
      {editor ? (
        <EditForm {...props} editor={editor} />
      ) : (
        <div className="voc-practice">
          {entry.definition && <Definition value={entry.definition} />}
          {entry.examples.length > 0 && (
            <>
              {entry.examples_by_teacher && (
                <span className="ui-detail">
                  Примеры отредактированы преподавателем
                </span>
              )}
              <Examples values={entry.examples} all={searching} />
            </>
          )}
          {entry.has_example_history && (
            <ExampleHistory
              key={entry.revision}
              studentId={props.studentId}
              entry={entry}
            />
          )}
          {teacher && !entry.examples.length && !entry.definition && (
            <span className="ui-sub">Пока без примеров</span>
          )}
          {!props.archived && (
            <div className="ui-row voc-practice-actions">
              {!teacher && (
                <SaveForLater studentId={studentId} entryId={entry.id} />
              )}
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
                {entry.examples.length ? "Изменить примеры" : "Добавить пример"}
              </button>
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
