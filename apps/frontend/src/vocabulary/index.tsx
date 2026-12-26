import { useConfirmChange } from "../ClassConfirm";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { BookOpen, BookPlus, Plus, RefreshCw, Search } from "lucide-react";
import type { Lesson } from "../types";
import { ApiError } from "../api";
import { Message, useSubmit } from "../studio";
import { useUnsavedChanges } from "../navigation";
import {
  useVocabulary,
  type Draft,
  type Editor,
  type Entry,
} from "./useVocabulary";
import EntryCard from "./EntryCard";
import { LexiconProvider } from "./WordGuide";
import ArchivedWords from "./ArchivedWords";
import PhraseRequests from "./PhraseRequests";
import ReviewCards from "./ReviewCards";
import Progress from "./Progress";
import AssignWords from "./AssignWords";
import {
  AliasField,
  DefinitionField,
  ExampleFields,
  WordFields,
  examplesData,
  wordData,
} from "./Fields";
import "./style.css";

type LessonVersion = Pick<Lesson, "id" | "title" | "revision">;

type Props = {
  studentId: number;
  teacher: boolean;
  archived?: boolean;
  quick?: boolean;
  focusId?: number;
  lessonId?: number;
  lesson?: LessonVersion | null;
  onCurrentLesson?: () => void;
  onLessonRefresh?: () => void;
  onRequestsChange?: () => void;
  lessons: Lesson[];
  compact?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
};

export default function Vocabulary(props: Props) {
  return (
    <LexiconProvider
      key={`${props.studentId}/${props.lessonId}/${props.teacher}/${props.focusId}/${props.quick}`}
    >
      <Dictionary {...props} />
    </LexiconProvider>
  );
}

const empty: Draft = { term: "", translation: "", topic: "", examples: [] };
const hasInput = (draft: Draft) =>
  Boolean(
    draft.term ||
    draft.topic ||
    draft.translation ||
    draft.definition ||
    draft.aliases?.some(Boolean) ||
    draft.examples.some(Boolean),
  );
const normalized = (text: string) =>
  text.trim().replace(/\s+/g, " ").toLowerCase();

function isChanged(editor: Editor) {
  const { action, original, draft } = editor;
  if (action === "definition")
    return (draft.definition?.trim() ?? "") !== (original.definition ?? "");
  if (action === "examples")
    return (
      JSON.stringify(examplesData(draft)) !== JSON.stringify(original.examples)
    );
  return (
    action === "edit" &&
    JSON.stringify(wordData(draft)) !== JSON.stringify(wordData(original))
  );
}

function Dictionary({
  studentId,
  teacher,
  archived = false,
  quick = false,
  focusId,
  lessonId,
  lesson,
  onCurrentLesson,
  onLessonRefresh,
  onRequestsChange,
  lessons,
  compact,
  onDirtyChange,
}: Props) {
  const inLesson = lessonId !== undefined || lesson !== undefined;
  const { entries, requests, stats, error, busy, reload, save, train } =
    useVocabulary(studentId, inLesson);
  const [draft, setDraft] = useState(empty);
  // undefined until the first input, null only after explicitly detaching the word.
  const [target, setTarget] = useState<LessonVersion | null>();
  const [editor, setEditor] = useState<Editor>();
  const [query, setQuery] = useState("");
  const [withoutExamples, setWithoutExamples] = useState(false);
  const [withoutDefinition, setWithoutDefinition] = useState(false);
  const [filter, setFilter] = useState("");
  const [topic, setTopic] = useState("");
  const [struggling, setStruggling] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [notice, setNotice] = useState("");
  const [requestDirty, setRequestDirty] = useState(false);
  const adding = useRef<HTMLFormElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const cardDirty = !!editor && isChanged(editor);
  const dirty = Boolean(busy || requestDirty || cardDirty || hasInput(draft));
  useUnsavedChanges(!onDirtyChange && dirty);
  useLayoutEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const titles = new Map(
    lessons.filter((l) => l.student === studentId).map((l) => [l.id, l]),
  );
  const current =
    lesson === undefined && lessonId !== undefined
      ? titles.get(lessonId)
      : lesson;
  const unavailable = inLesson && !current;
  const changed =
    inLesson &&
    target !== null &&
    (unavailable ||
      (hasInput(draft) &&
        (target?.id !== current?.id ||
          target?.revision !== current?.revision)));
  const canAdd =
    !archived && !!draft.term.trim() && !busy && !!entries && !changed;
  // A socket may report unpublishing before the next dictionary response.
  const hiddenId = unavailable ? (lessonId ?? target?.id) : undefined;
  if (hiddenId !== undefined) titles.delete(hiddenId);
  const published = (id: number) => titles.get(id)?.published === true;
  const questions = requests?.filter(
    ({ lesson_id }) =>
      lesson_id === null ||
      (lesson_id !== hiddenId && (teacher || published(lesson_id))),
  );
  const all = useMemo(() => {
    const visibleIds = new Set(
      lessons.filter((l) => l.published).map((l) => l.id),
    );
    return (entries ?? []).filter(
      (e) =>
        e.lesson_id !== hiddenId &&
        (teacher || e.lesson_id === null || visibleIds.has(e.lesson_id)),
    );
  }, [entries, lessons, hiddenId, teacher]);
  const lessonIds = new Set(all.map((e) => e.lesson_id));
  const focused = focusId !== undefined && all.some((e) => e.id === focusId);
  useLayoutEffect(() => {
    if (!focused) return;
    const frame = requestAnimationFrame(() => {
      const card = list.current?.querySelector<HTMLElement>(
        `[data-entry-id="${focusId}"]`,
      );
      card?.focus({ preventScroll: true });
      card?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusId, focused]);
  const topics = new Map<string, string>();
  for (const word of all) {
    if (word.topic) topics.set(normalized(word.topic), word.topic);
  }
  if (topic && !topics.has(topic)) topics.set(topic, topic);
  const misses = new Set(
    stats.filter((s) => s.last !== "correct").map((s) => s.id),
  );
  if (current) lessonIds.add(current.id);
  // Keep the selected filter if its last word is removed while the list is open.
  const activeFilter = filter === String(hiddenId) ? "" : filter;
  if (activeFilter)
    lessonIds.add(activeFilter === "null" ? null : Number(activeFilter));
  const text = normalized(query);
  const filtered = Boolean(
    text ||
    withoutExamples ||
    withoutDefinition ||
    activeFilter ||
    topic ||
    struggling,
  );
  const matches = (entry: Entry) =>
    (!activeFilter || activeFilter === String(entry.lesson_id)) &&
    (!topic || topic === normalized(entry.topic)) &&
    (!struggling || misses.has(entry.id)) &&
    (!withoutExamples || !entry.examples.length) &&
    (!withoutDefinition || !entry.definition) &&
    (!text ||
      [
        entry.term,
        entry.translation,
        entry.topic,
        entry.definition ?? "",
        ...(entry.aliases ?? []),
        ...entry.examples,
      ].some((s) => normalized(s).includes(text)));
  const results = all.filter(matches);
  // An active form must survive searching, live edits and remote deletions.
  const open = editor && all.find((e) => e.id === editor.original.id);
  const pinned = editor && (!open || !matches(open));
  const shown = pinned ? [open ?? editor.original, ...results] : results;
  function reset() {
    setQuery("");
    setWithoutExamples(false);
    setWithoutDefinition(false);
    setFilter("");
    setTopic("");
    setStruggling(false);
  }
  const confirmChange = useConfirmChange();
  async function change(next?: Editor) {
    if (
      next &&
      editor &&
      next.original.id !== editor.original.id &&
      cardDirty &&
      !(await confirmChange(
        "В другой записи есть несохранённый текст. Отменить правки и открыть эту запись?",
      ))
    )
      return;
    setEditor(next);
    setNotice("");
  }
  const form = useSubmit(async () => {
    if (!canAdd) return;
    try {
      await save("add", {
        ...wordData(draft),
        lesson_id: target?.id ?? null,
        lesson_revision: target?.revision,
        ...(draft.definition?.trim() && {
          definition: draft.definition.trim(),
        }),
        examples: examplesData(draft),
      });
    } catch (e) {
      if (target && e instanceof ApiError && [404, 409].includes(e.status))
        onLessonRefresh?.();
      throw e;
    }
    setTarget(undefined);
    setDraft(empty);
    setShowNew(true);
    reset();
    setNotice("Слово добавлено");
    requestAnimationFrame(() =>
      adding.current?.querySelector<HTMLInputElement>("[name=term]")?.focus(),
    );
  });
  function update(next: Draft) {
    form.clearError();
    setNotice("");
    if (!hasInput(next)) setTarget(undefined);
    else if (!hasInput(draft) && target === undefined && current)
      setTarget(current);
    setDraft(next);
    if (!collapsible) setShowNew(true);
  }
  const collapsible = !compact && !!all.length;
  const expanded = !collapsible || showNew;
  return (
    <div className={"voc" + (compact ? " voc-compact" : "")}>
      {archived && (
        <p role="status" className="ui-sub">
          Ученик в архиве. Словарь доступен только для чтения.
          {dirty && " Скопируйте несохранённый текст перед выходом."}
        </p>
      )}
      {focusId !== undefined && entries && !focused && (
        <p role="status">Слово больше недоступно.</p>
      )}
      {!compact && !!entries && (!!all.length || quick) && (
        <div className="voc-overview">
          {filtered && (
            <div className="ui-sub ui-between">
              В выборке · {results.length} из {all.length}
              <button type="button" className="ui-link" onClick={reset}>
                Все слова
              </button>
            </div>
          )}
          <ReviewCards
            entries={results}
            all={all}
            teacher={teacher}
            archived={archived}
            quick={quick && !teacher && !archived}
            busy={!!busy}
            train={train}
          />
          <div className="voc-overview-actions">
            <Progress entries={results} stats={stats} />
            {teacher && !archived && (
              <AssignWords
                studentId={studentId}
                entries={results}
                lessons={lessons}
                misses={misses}
                busy={!!busy}
              />
            )}
          </div>
        </div>
      )}
      <PhraseRequests
        teacher={teacher}
        archived={archived}
        lessons={titles}
        requests={questions}
        current={current && published(current.id) ? current : undefined}
        inLesson={inLesson}
        busy={busy}
        save={save}
        onLessonRefresh={onLessonRefresh}
        onRequestsChange={onRequestsChange}
        onDirtyChange={setRequestDirty}
        onResolved={() => {
          reset();
          setNotice("Ответ в словаре");
        }}
      />
      {collapsible && (!archived || hasInput(draft)) && (
        <button
          type="button"
          aria-expanded={expanded}
          className="ui-link voc-new-trigger"
          onClick={() => setShowNew(!showNew)}
        >
          <BookPlus aria-hidden />
          {expanded ? "Свернуть форму" : "Новое слово"}
          {!expanded && hasInput(draft) && " · Черновик"}
        </button>
      )}
      {expanded && (!archived || hasInput(draft)) && (
        <form
          className="ui-form voc-add"
          aria-label="Новое слово"
          autoComplete="off"
          ref={adding}
          onSubmit={form.submit}
        >
          <div className="voc-title">
            <BookPlus aria-hidden />
            <strong>Новое слово</strong>
            {target === null ? (
              <span>Вне уроков</span>
            ) : (
              current && <span>{current.title}</span>
            )}
          </div>
          {teacher &&
            current &&
            titles.get(current.id)?.published === false &&
            target !== null && (
              <p className="ui-sub">
                Ученик увидит слова из этого урока после его публикации.
              </p>
            )}
          <fieldset disabled={!!busy}>
            <WordFields
              draft={draft}
              update={update}
              focus={compact && teacher}
              readOnly={archived}
            />
            <div className="ui-row voc-add-extras">
              <ExampleFields
                teacher={teacher}
                draft={draft}
                update={update}
                readOnly={archived}
              />
              <DefinitionField
                draft={draft}
                update={update}
                teacher={teacher}
                readOnly={archived}
              />
              <AliasField draft={draft} update={update} readOnly={archived} />
            </div>
          </fieldset>
          {changed && !busy ? (
            <div className="voc-conflict" role="alert">
              {current ? (
                <>
                  <strong>Урок изменился во время ввода.</strong>
                  <p>
                    {target && target.title !== current.title && (
                      <>Раньше — «{target.title}». </>
                    )}
                    Сейчас — «{current.title}». Проверьте, к какому уроку
                    добавить слово.
                  </p>
                </>
              ) : (
                <p>
                  Урок больше недоступен. Вы можете добавить слово в словарь без
                  привязки к уроку.
                </p>
              )}
              <button
                type="button"
                className="ui-link"
                onClick={() => {
                  form.clearError();
                  setTarget(current ?? null);
                }}
              >
                {current ? "Использовать текущий урок" : "Продолжить без урока"}
              </button>
            </div>
          ) : (
            <Message error={form.error} />
          )}
          <div className="ui-row voc-add-actions">
            <span className="ui-sub" role="status">
              {notice || "Можно сохранить только слово."}
            </span>
            <button type="submit" className="ui-btn" disabled={!canAdd}>
              <Plus aria-hidden />
              {busy === "add" ? "Добавляем…" : "Добавить слово"}
            </button>
          </div>
        </form>
      )}

      <div className="voc-list" ref={list}>
        <div className="ui-between">
          <h2>
            Слова и фразы{" "}
            {entries && (
              <span>
                {filtered ? `${results.length} из ${all.length}` : all.length}
              </span>
            )}
          </h2>
          <div className="ui-row">
            {filtered && (
              <button type="button" className="ui-link" onClick={reset}>
                Сбросить фильтры
              </button>
            )}
            <button
              type="button"
              className="ui-icon"
              aria-label="Обновить словарь"
              title="Обновить словарь"
              disabled={!!busy}
              onClick={() => void reload()}
            >
              <RefreshCw aria-hidden />
            </button>
          </div>
        </div>
        {!archived && entries && (
          <ArchivedWords
            studentId={studentId}
            teacher={teacher}
            entries={entries}
            lessons={titles}
            busy={!!busy}
            save={save}
            onRestored={reset}
          />
        )}
        <div
          className={
            "ui-form voc-filters" +
            (!compact && topics.size ? " voc-with-topics" : "")
          }
        >
          <label className="voc-search">
            <Search aria-hidden />
            <input
              type="search"
              aria-label="Поиск по словарю"
              placeholder="Поиск по словарю"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <label>
            <select
              aria-label="Фильтр по уроку"
              value={activeFilter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">Все уроки</option>
              {[...lessonIds].map((id) => {
                if (id === null)
                  return (
                    <option value="null" key="null">
                      Вне уроков
                    </option>
                  );
                const lesson = titles.get(id);
                return (
                  <option value={id} key={id}>
                    {lesson?.title ?? `Урок №${id}`}
                  </option>
                );
              })}
            </select>
          </label>
          {!compact && topics.size > 0 && (
            <label>
              <select
                aria-label="Фильтр по теме"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
              >
                <option value="">Все темы</option>
                {[...topics]
                  .sort((a, b) => a[1].localeCompare(b[1], "ru"))
                  .map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <div className="voc-toggles">
            <label className="ui-check">
              <input
                type="checkbox"
                checked={withoutExamples}
                onChange={(e) => setWithoutExamples(e.target.checked)}
              />
              Без примеров
            </label>
            <label className="ui-check">
              <input
                type="checkbox"
                checked={withoutDefinition}
                onChange={(e) => setWithoutDefinition(e.target.checked)}
              />
              Без определения
            </label>
            {!compact && (struggling || misses.size > 0) && (
              <label className="ui-check">
                <input
                  type="checkbox"
                  checked={struggling}
                  onChange={(e) => setStruggling(e.target.checked)}
                />
                С ошибкой или подсказкой
              </label>
            )}
          </div>
        </div>
        <Message error={error} />
        {pinned && open && (
          <p className="ui-sub">
            Редактируемая запись остаётся видимой вне результатов поиска.
          </p>
        )}
        {!entries && !editor ? (
          !error && <p role="status">Загружаем словарь…</p>
        ) : shown.length === 0 ? (
          <div className="voc-empty">
            <BookOpen aria-hidden />
            <strong>
              {filtered ? "Ничего не найдено" : "Здесь появятся слова и фразы"}
            </strong>
            <p>
              {filtered
                ? "Измените запрос или сбросьте фильтры."
                : teacher
                  ? "Добавляйте слова вместе с учеником. Здесь вы увидите его примеры."
                  : "Добавляйте слова, определения и примеры. Их увидит преподаватель."}
            </p>
          </div>
        ) : (
          shown.map((entry) => (
            <EntryCard
              key={entry.id}
              studentId={studentId}
              entry={entry}
              teacher={teacher}
              archived={archived}
              onCurrentLesson={
                entry.lesson_id === lessonId ? onCurrentLesson : undefined
              }
              lesson={
                entry.lesson_id === null
                  ? undefined
                  : titles.get(entry.lesson_id)
              }
              editor={editor?.original.id === entry.id ? editor : undefined}
              missing={!!editor && editor.original.id === entry.id && !open}
              searching={!!text}
              change={change}
              busy={!!busy}
              save={save}
            />
          ))
        )}
      </div>
    </div>
  );
}
