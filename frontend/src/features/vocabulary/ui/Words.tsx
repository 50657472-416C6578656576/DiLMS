import { tr } from '../../../shared/i18n';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { stopPronunciation } from '../model/pronunciation';
import {
  Archive as ArchiveIcon,
  BookOpen,
  ChevronDown,
  Layers,
  MessageCircleQuestionMark,
  RefreshCw,
  Search,
} from 'lucide-react';
import { api, read, withKey, type Read } from '../../../shared/api/client';
import { availableData, useRead, useAccount, useRefresh } from '../../../shared/api/queries';
import { useWarnOnLeave } from '../../../shared/lib/navigation';
import { Form, Remote, Empty, Note, Field, value } from '../../../shared/ui';
import { PracticeWords, FreePractice, useReviewQueue } from './Training';
import { Batch } from './Batch';
import { Progress } from './Progress';
import { Dialog } from '../../../shared/ui/Dialog';
import { WordFilters, allWords, selectionOf, useWordSources, type LessonSource } from './Filters';
import { WordCard } from './WordCard';
import { Pronounce } from './Pronounce';
import { AddWord, lessonContext } from './WordFields';
import './words.css';

type Vocabulary = Read<'/api/v2/students/{student_id}/vocabulary'>;
export type Entry = Vocabulary['items'][number];
export type Live = Read<'/api/v2/lessons/{lesson_id}/room'>;

async function vocabulary(student_id: number, archived: boolean, signal: AbortSignal) {
  const path = { student_id };
  const page = await read(
    api.GET('/api/v2/students/{student_id}/vocabulary', {
      signal,
      params: { path, query: { archived } },
    }),
  );
  let { next_cursor: cursor, questions_cursor } = page;
  while (cursor || questions_cursor) {
    const more = await read(
      api.GET('/api/v2/students/{student_id}/vocabulary', {
        signal,
        params: { path, query: { archived, cursor, questions_cursor } },
      }),
    );
    if (cursor) {
      page.items.push(...more.items);
      cursor = more.next_cursor;
    }
    if (questions_cursor) {
      page.questions.push(...more.questions);
      questions_cursor = more.questions_cursor;
    }
  }
  return page;
}
function Archive({ student_id, onRestored }: { student_id: number; onRestored: () => void }) {
  const [open, setOpen] = useState(false);
  const [filters, setFilters] = useState(allWords);
  const archive = useRead(
    ['words', student_id, true],
    (signal) => vocabulary(student_id, true, signal),
    undefined,
    open,
  );
  const sources = useWordSources(student_id, open ? availableData(archive)?.items : undefined);
  return (
    <>
      <button type="button" className="link" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <ArchiveIcon size={16} aria-hidden />
        {tr(' Архив')}
      </button>
      {open && (
        <Dialog title={tr('Архив слов')} onClose={() => setOpen(false)}>
          <Remote query={archive}>
            {({ items }) => {
              const visible = selectionOf(items, filters);
              if (!items.length) return <Empty>{tr('В архиве пока нет слов.')}</Empty>;
              return (
                <div className="word-archive">
                  <WordFilters
                    sources={sources}
                    items={items}
                    filters={filters}
                    setFilters={setFilters}
                  />
                  {visible.length ? (
                    visible.map((item) => (
                      <WordCard
                        key={item.id}
                        item={item}
                        onRestored={onRestored}
                        searching={!!filters.query.trim()}
                        source={item.lesson_id == null ? undefined : sources.get(item.lesson_id)}
                      />
                    ))
                  ) : (
                    <Empty>{tr('Нет слов в этой подборке.')}</Empty>
                  )}
                </div>
              );
            }}
          </Remote>
          <button type="button" className="quiet" onClick={() => setOpen(false)}>
            {tr('Активные')}
          </button>
        </Dialog>
      )}
    </>
  );
}

function Questions({
  questions,
  student_id,
  teacher,
  room,
  sources,
  onAnswered,
}: {
  questions: Vocabulary['questions'];
  student_id: number;
  teacher: boolean;
  room: Live | undefined;
  sources: Map<number, LessonSource>;
  onAnswered: () => void;
}) {
  const [dirty, setDirty] = useState(false);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  function updateAnswer(id: number, term: string) {
    setAnswers((current) => {
      const next = { ...current };
      if (term) next[id] = term;
      else delete next[id];
      return next;
    });
  }
  // A pupil may withdraw the question while the teacher is still writing.
  const removed = Object.keys(answers)
    .map(Number)
    .filter((id) => !questions.some((q) => q.id === id));
  useWarnOnLeave(removed.length > 0);
  if (teacher && !questions.length && !removed.length) return null;
  const title = (
    <>
      <MessageCircleQuestionMark size={19} aria-hidden />
      {tr('Как это сказать?')}
    </>
  );
  return (
    <section className="word-questions" aria-label={tr('Вопросы о переводе')}>
      <div className="inline between">
        {teacher ? (
          <h2 className="inline">{title}</h2>
        ) : (
          <details>
            <summary>
              {title}
              <ChevronDown size={16} aria-hidden />
              {dirty && <small>{tr('Черновик вопроса')}</small>}
            </summary>
            <Form
              reset
              label={tr('Задать вопрос')}
              onDirtyChange={setDirty}
              version={room ? room.lesson.id + '/' + room.lesson.version : null}
              compare={
                room && (
                  <p>
                    {tr(
                      'Проверьте урок перед отправкой вопроса. Сейчас выбран «{0}».',
                      room.lesson.title,
                    )}
                  </p>
                )
              }
              run={(data, key) =>
                api.POST('/api/v2/phrase-requests', {
                  headers: withKey(key),
                  body: { student_id, phrase: value(data, 'phrase'), ...lessonContext(room) },
                })
              }
            >
              <Note
                name="phrase"
                label={tr('Фраза по-русски')}
                required
                rows={2}
                maxLength={500}
                placeholder={tr('Например, «Давай перенесём встречу на завтра»')}
              />
              <small>
                {tr('Ответ преподавателя появится в словаре.')}
                {room && tr(' Урок «{0}».', room.lesson.title)}
              </small>
            </Form>
          </details>
        )}
        {!!questions.length && (
          <small role="status">
            {tr('Ждут ответа · ')}
            {questions.length}
          </small>
        )}
      </div>
      {!!questions.length && (
        <ul>
          {questions.map((question) => {
            const source = question.lesson_id == null ? undefined : sources.get(question.lesson_id);
            return (
              <li key={question.id} aria-label={question.phrase}>
                <div>
                  <strong>{question.phrase}</strong>
                  <small className="inline">
                    {question.lesson_id == null ? (
                      tr('Вне уроков')
                    ) : (
                      <>
                        <BookOpen size={14} aria-hidden />
                        {source?.title || tr('Урок №') + question.lesson_id}
                      </>
                    )}
                  </small>
                </div>
                <Form
                  label={teacher ? tr('Ответить и сохранить') : tr('Отозвать вопрос')}
                  secondary={!teacher}
                  version={
                    teacher
                      ? [question.version, question.lesson_id, source?.version, source?.hidden].join('/')
                      : question.version
                  }
                  compare={teacher && <p>{tr('Проверьте вопрос и урок перед отправкой ответа.')}</p>}
                  previewError={
                    teacher && !!source?.hidden && tr('Ответ можно сохранить после публикации урока.')
                  }
                  onDirtyChange={(dirty) => {
                    if (!dirty) updateAnswer(question.id, '');
                  }}
                  run={async (data, key) => {
                    const lesson =
                      source ??
                      (question.lesson_id
                        ? await read(
                            api.GET('/api/v2/lessons/{lesson_id}', {
                              params: { path: { lesson_id: question.lesson_id } },
                            }),
                          )
                        : null);
                    await api.POST('/api/v2/phrase-requests/{request_id}/resolutions', {
                      headers: withKey(key),
                      params: { path: { request_id: question.id } },
                      body: {
                        expected_version: question.version,
                        action: teacher ? 'answer' : 'withdraw',
                        term: teacher ? value(data, 'term') : null,
                        lesson_version: lesson?.version ?? null,
                      },
                    });
                    if (teacher) onAnswered();
                  }}
                >
                  {teacher && (
                    <>
                      <Field
                        name="term"
                        label={tr('Как сказать по-английски')}
                        lang="en"
                        required
                        maxLength={160}
                        autoComplete="off"
                        value={answers[question.id] ?? ''}
                        onChange={(event) => updateAnswer(question.id, event.currentTarget.value)}
                      />
                      <Pronounce term={answers[question.id] ?? ''} />
                    </>
                  )}
                </Form>
              </li>
            );
          })}
        </ul>
      )}
      {removed.map((id) => (
        <div key={id}>
          <p role="alert">
            {tr('Вопрос закрыт или недоступен. Скопируйте свой ответ перед закрытием.')}
          </p>
          <input
            aria-label={tr('Несохранённый ответ')}
            lang="en"
            readOnly
            value={answers[id]}
            onFocus={(event) => event.currentTarget.select()}
          />
          <button type="button" className="link" onClick={() => updateAnswer(id, '')}>
            {tr('Убрать ответ')}
          </button>
        </div>
      ))}
    </section>
  );
}

function TeacherReviewCounts({
  student_id,
  items,
  ready,
}: {
  student_id: number;
  items: Entry[];
  ready: boolean;
}) {
  // The server computes today's queue in the pupil's timezone, which may differ from the teacher's.
  const queue = useReviewQueue(student_id, false);
  if (!ready || !queue.isSuccess || queue.fetchStatus !== 'idle') return null;
  const byEntry = new Map(queue.data.map((card) => [card.entry_id, card]));
  let fresh = 0;
  let due = 0;
  let later = 0;
  for (const item of items) {
    if (!item.review) continue;
    const card = byEntry.get(item.id);
    // A refetch can straddle a change of meaning or a completed review.
    if (card && (card.meaning_version !== item.meaning_version || card.due_on !== item.review.due_on))
      return null;
    if (card) {
      if (card.fresh) fresh++;
      else due++;
    } else if (item.review.due_on !== null) later++;
    else return null;
  }
  if (!(fresh || due || later)) return null;
  return (
    <div className="review-counts">
      <span>
        {tr('Новых · ')}
        {fresh}
      </span>
      <span>
        {tr('К повторению · ')}
        {due}
      </span>
      <span>
        {tr('Позже · ')}
        {later}
      </span>
    </div>
  );
}

export function Words({
  active = true,
  student_id,
  room,
  wordId,
  bookmark,
}: {
  active?: boolean;
  student_id: number;
  room?: Live;
  wordId?: number | undefined;
  bookmark?: (id: number) => ReactNode;
}) {
  const teacher = useAccount().role === 'teacher';
  // The lesson drawer keeps word drafts mounted while hidden. Release media immediately.
  useLayoutEffect(() => {
    if (!active) stopPronunciation();
  }, [active]);
  const [view, setView] = useState({ wordId, filters: allWords });
  // A new bookmark clears filters without remounting the add and edit forms.
  if (view.wordId !== wordId) setView({ wordId, filters: allWords });
  const { filters } = view;
  const search = useRef<HTMLInputElement>(null);
  const add = useRef<HTMLDetailsElement>(null);
  const refresh = useRefresh();
  const list = useRead(
    ['words', student_id, false],
    (signal) => vocabulary(student_id, false, signal),
    room ? 10000 : undefined,
  );
  const page = availableData(list);
  const dictionary = page?.items;
  const empty = dictionary?.length === 0;
  const selection = dictionary && selectionOf(dictionary, filters);
  const sources = useWordSources(student_id, dictionary, room, page?.questions);
  const reset = () => setView({ wordId, filters: allWords });
  return (
    <div className="dictionary">
      {(!teacher || !!dictionary?.length) && (
        <section className="word-overview">
          <div className="word-training">
            <h2 className="inline">
              <Layers size={18} aria-hidden />
              {teacher ? tr('Тренировка слов') : tr('Повторение на сегодня')}
            </h2>
            {empty ? (
              <>
                <small>{tr('Добавьте первое слово, чтобы начать повторение.')}</small>
                <button
                  type="button"
                  onClick={() => {
                    if (!add.current) return;
                    add.current.open = true;
                    add.current.querySelector('input')?.focus();
                  }}
                >
                  {tr('Добавить первое слово')}
                </button>
              </>
            ) : !teacher ? (
              <PracticeWords
                student_id={student_id}
                launch
                dictionary={dictionary}
                filter={
                  selection && selection !== dictionary
                    ? { key: JSON.stringify(filters), items: selection }
                    : undefined
                }
              />
            ) : (
              <>
                {!room && selection && dictionary?.some((item) => item.review) && (
                  <TeacherReviewCounts
                    student_id={student_id}
                    items={selection}
                    ready={list.isSuccess && list.fetchStatus === 'idle'}
                  />
                )}
                <small>{tr('Предпросмотр не изменит результаты ученика.')}</small>
              </>
            )}
            {dictionary && !empty && selection && (
              <FreePractice items={dictionary} selection={selection} teacher={teacher} />
            )}
          </div>
          {!empty && (
            <div className="word-overview-actions inline">
              {selection && (
                <>
                  <Progress items={selection} />
                  {teacher && (
                    <Batch
                      items={selection}
                      student_id={student_id}
                      room={room?.role === 'teacher' ? room : undefined}
                    />
                  )}
                  {selection !== dictionary && (
                    <small>
                      {tr('В подборке · ')}
                      {selection.length}
                      {tr(' из ')}
                      {dictionary?.length}
                    </small>
                  )}
                </>
              )}
              <button
                type="button"
                className="link"
                disabled={!dictionary}
                onClick={() => search.current?.focus()}
              >
                <Search size={16} aria-hidden />
                {tr(' К списку слов')}
              </button>
            </div>
          )}
        </section>
      )}
      <Remote query={list}>
        {({ items, questions }) => {
          const visible = selection ?? selectionOf(items, filters);
          const matches = new Set(visible.map((item) => item.id));
          const target =
            wordId === undefined
              ? undefined
              : items.find((item) => item.id === wordId && item.student_id === student_id);
          return (
            <>
              <Questions
                key={student_id}
                questions={questions}
                teacher={teacher}
                student_id={student_id}
                room={room}
                sources={sources}
                onAnswered={reset}
              />
              <AddWord student_id={student_id} room={room} panel={add} onAdded={reset} />
              <section className="paper word-entries">
                <div className="inline between">
                  <h2>
                    {tr('Слова')}{' '}
                    <span>
                      · {visible !== items ? visible.length + tr(' из ') : ''}
                      {items.length}
                    </span>
                  </h2>
                  <div className="inline">
                    <Archive key={wordId} student_id={student_id} onRestored={reset} />
                    <button
                      type="button"
                      className="quiet word-refresh"
                      aria-label={tr('Обновить словарь')}
                      title={tr('Обновить словарь')}
                      disabled={list.isFetching}
                      onClick={() => {
                        void refresh('words', student_id);
                        void refresh('word-lessons', student_id);
                        if (!teacher || !room) void refresh('reviews', student_id, false);
                      }}
                    >
                      <RefreshCw size={17} aria-hidden />
                    </button>
                  </div>
                </div>
                {wordId !== undefined && !target && (
                  <p role="status">{tr('Слово из закладки недоступно в этом словаре.')}</p>
                )}
                <WordFilters
                  sources={sources}
                  room={room}
                  items={items}
                  filters={filters}
                  setFilters={(filters) => setView({ wordId, filters })}
                  search={search}
                />
                {items.map((item) => (
                  <WordCard
                    key={item.id}
                    item={item}
                    source={item.lesson_id == null ? undefined : sources.get(item.lesson_id)}
                    visible={matches.has(item.id)}
                    focused={target === item}
                    searching={!!filters.query.trim()}
                    search={search}
                    bookmark={bookmark?.(item.id)}
                  />
                ))}
                {!visible.length && (
                  <div className="word-empty">
                    <BookOpen size={24} aria-hidden />
                    {items.length ? (
                      <>
                        <strong>{tr('Нет слов в этой подборке.')}</strong>
                        <p>{tr('Измените запрос или сбросьте фильтры.')}</p>
                      </>
                    ) : (
                      <>
                        <strong>{tr('Здесь появятся слова и фразы')}</strong>
                        <p>{tr('Добавьте слово и перевод, чтобы начать.')}</p>
                      </>
                    )}
                  </div>
                )}
              </section>
            </>
          );
        }}
      </Remote>
    </div>
  );
}
