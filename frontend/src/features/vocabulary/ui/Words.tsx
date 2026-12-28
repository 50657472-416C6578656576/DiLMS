import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Search, Volume2 } from 'lucide-react';
import { api, read, withKey, collect, type Read } from '../../../shared/api/client';
import { useRead, useAccount } from '../../../shared/api/queries';
import { Form, Remote, Empty, Note, Field, value } from '../../../shared/ui';
import { PracticeWords, FreePractice } from './Training';
import { Batch } from './Batch';
import { Progress } from './Progress';
import { Dialog } from '../../../shared/ui/Dialog';
import { WordFilters, allWords, selectionOf } from './Filters';
import { Lookup, fillTranslation } from './Lookup';
import './words.css';

type Vocabulary = Read<'/api/v2/students/{student_id}/vocabulary'>;
export type Entry = Vocabulary['items'][number];
export type Live = Read<'/api/v2/lessons/{lesson_id}/room'>;
function lines(value: string) {
  return value
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}
function fields(data: FormData, full = true) {
  return {
    ...(full
      ? {
          term: value(data, 'term'),
          translation: value(data, 'translation'),
          aliases: lines(value(data, 'aliases')),
          topic: value(data, 'topic'),
        }
      : {}),
    definition: value(data, 'definition'),
    examples: lines(value(data, 'examples')),
  };
}
function WordFields({ item, full = true }: { item?: Entry; full?: boolean }) {
  return (
    <>
      {full && (
        <>
          <Field name="term" label="Слово или фраза" required defaultValue={item?.term} />
          <Field name="translation" label="Перевод" required defaultValue={item?.translation} />
          <Field name="topic" label="Тема" defaultValue={item?.topic} />
          <Note
            name="aliases"
            label="Другие формы по одной на строку"
            defaultValue={item?.aliases.join('\n')}
          />
        </>
      )}
      <Note name="definition" label="Определение" defaultValue={item?.definition} />
      <Note
        name="examples"
        label="Примеры по одному на строку"
        defaultValue={item?.examples.join('\n')}
      />
    </>
  );
}
function History({ id }: { id: number }) {
  const query = useRead(['word-history', id], (signal) =>
    collect((cursor) =>
      read(
        api.GET('/api/v2/vocabulary/entries/{entry_id}/history', {
          signal,
          params: { path: { entry_id: id }, query: cursor ? { cursor } : {} },
        }),
      ),
    ),
  );
  return (
    <Remote query={query}>
      {(items) =>
        items.length ? (
          items.map((old) => <p key={old.id}>{old.body}</p>)
        ) : (
          <Empty>Нет прежних примеров</Empty>
        )
      }
    </Remote>
  );
}
function Word({
  item,
  bookmark,
  visible = true,
  focused = false,
}: {
  item: Entry;
  bookmark?: ReactNode;
  visible?: boolean;
  focused?: boolean;
}) {
  const [dirty, setDirty] = useState(false);
  const card = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!focused) return;
    card.current?.focus({ preventScroll: true });
    card.current?.scrollIntoView?.({ block: 'center' });
  }, [focused]);
  const [history, setHistory] = useState(false);
  const full = useAccount().role === 'teacher' || item.own;
  const path = { entry_id: item.id };
  const [error, setError] = useState('');
  if (!visible && !dirty) return null;
  function speak() {
    const synthesis = window.speechSynthesis;
    const voice = synthesis
      ?.getVoices()
      .find((voice) => voice.localService && voice.lang.startsWith('en'));
    if (!voice) {
      setError('Нет локального английского голоса.');
      return;
    }
    const speech = new SpeechSynthesisUtterance(item.term);
    speech.voice = voice;
    synthesis.cancel();
    synthesis.speak(speech);
  }
  const archiveAction = full && (
    <Form
      secondary
      label={item.archived ? 'Восстановить' : 'В архив'}
      version={item.version}
      confirm={
        dirty ? 'В этом слове есть несохранённые изменения. Отменить правки и убрать слово в архив?' : ''
      }
      run={() =>
        api.PATCH('/api/v2/vocabulary/entries/{entry_id}', {
          params: { path },
          body: { expected_version: item.version, archived: !item.archived },
        })
      }
    />
  );
  return (
    <article
      ref={card}
      className="entry stack"
      tabIndex={focused ? -1 : undefined}
      data-entry-id={item.id}
    >
      {!visible && <small role="status">Редактируемое слово остаётся видимым вне подборки.</small>}
      <div className="row">
        <div>
          <h3>{item.term}</h3>
          <span>{item.translation}</span>
        </div>
        <button className="quiet" aria-label="Прослушать слово" onClick={speak}>
          <Volume2 size={18} />
        </button>
      </div>
      {error && <small role="alert">{error}</small>}
      {item.definition && <p>{item.definition}</p>}
      {item.examples.map((example, i) => (
        <p key={i}>{example}</p>
      ))}
      {item.archived ? (
        archiveAction
      ) : (
        <details>
          <summary>Изменить слово и примеры</summary>
          <div className="stack">
            <Form
              version={item.version}
              onDirtyChange={setDirty}
              compare={
                <p>
                  {item.term} · {item.translation} · {item.examples.join(' · ')}
                </p>
              }
              run={(data) =>
                api.PATCH('/api/v2/vocabulary/entries/{entry_id}', {
                  params: { path },
                  body: { ...fields(data, full), expected_version: item.version },
                })
              }
            >
              <WordFields item={item} full={full} />
            </Form>
            <button className="link" onClick={() => setHistory(!history)}>
              История примеров
            </button>
            {history && <History id={item.id} />}
            {archiveAction}
          </div>
        </details>
      )}
      {!item.archived && bookmark}
    </article>
  );
}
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
function Archive({ student_id }: { student_id: number }) {
  const [open, setOpen] = useState(false);
  const [filters, setFilters] = useState(allWords);
  const archive = useRead(
    ['words', student_id, true],
    (signal) => vocabulary(student_id, true, signal),
    undefined,
    open,
  );
  return (
    <>
      <button type="button" className="quiet" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Архив
      </button>
      {open && (
        <Dialog title="Архив слов" onClose={() => setOpen(false)}>
          <Remote query={archive}>
            {({ items }) => {
              const visible = selectionOf(items, filters);
              if (!items.length) return <Empty>В архиве пока нет слов.</Empty>;
              return (
                <>
                  <WordFilters
                    student_id={student_id}
                    items={items}
                    filters={filters}
                    setFilters={setFilters}
                  />
                  {visible.length ? (
                    visible.map((item) => <Word key={item.id} item={item} />)
                  ) : (
                    <Empty>Нет слов в этой подборке.</Empty>
                  )}
                </>
              );
            }}
          </Remote>
          <button type="button" className="quiet" onClick={() => setOpen(false)}>
            Активные
          </button>
        </Dialog>
      )}
    </>
  );
}

export function Words({
  student_id,
  room,
  wordId,
  bookmark,
}: {
  student_id: number;
  room?: Live;
  wordId?: number | undefined;
  bookmark?: (id: number) => ReactNode;
}) {
  const teacher = useAccount().role === 'teacher';
  const [view, setView] = useState({ wordId, filters: allWords });
  // A new bookmark clears filters without remounting the add and edit forms.
  if (view.wordId !== wordId) setView({ wordId, filters: allWords });
  const { filters } = view;
  const search = useRef<HTMLInputElement>(null);
  const add = useRef<HTMLDetailsElement>(null);
  const [notice, setNotice] = useState('');
  const list = useRead(
    ['words', student_id, false],
    (signal) => vocabulary(student_id, false, signal),
    room ? 10000 : undefined,
  );
  const context = room ? { lesson_id: room.lesson.id, lesson_version: room.lesson.version } : {};
  const dictionary = list.isSuccess ? list.data.items : undefined;
  const empty = dictionary?.length === 0;
  const selection = dictionary && selectionOf(dictionary, filters);
  return (
    <div className={'dictionary columns' + (teacher ? '' : ' pupil-dictionary')}>
      {!teacher && (
        <section className="paper stack">
          <div className="inline between">
            <h2>Повторение на сегодня</h2>
            {!empty && (
              <button
                className="quiet"
                disabled={!list.isSuccess}
                onClick={() => search.current?.focus()}
              >
                <Search size={16} /> К списку слов
              </button>
            )}
          </div>
          {empty ? (
            <>
              <p>Добавьте первое слово, чтобы начать повторение.</p>
              <button
                onClick={() => {
                  if (!add.current) return;
                  add.current.open = true;
                  add.current.querySelector('input')?.focus();
                }}
              >
                Добавить первое слово
              </button>
            </>
          ) : (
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
          const entries = (
            <section className="paper stack word-entries">
              <div className="inline between">
                <h2>
                  Слова · {visible !== items ? visible.length + ' из ' : ''}
                  {items.length}
                </h2>
                <Archive key={wordId} student_id={student_id} />
              </div>
              {wordId !== undefined && !target && (
                <p role="status">Слово из закладки недоступно в этом словаре.</p>
              )}
              <WordFilters
                student_id={student_id}
                room={room}
                items={items}
                filters={filters}
                setFilters={(filters) => setView({ wordId, filters })}
                search={search}
              />
              {!!items.length && (
                <div className="inline">
                  <FreePractice items={items} selection={visible} teacher={teacher} />
                  <Progress items={visible} />
                </div>
              )}
              {items.map((item) => (
                <Word
                  key={item.id}
                  item={item}
                  visible={matches.has(item.id)}
                  focused={target === item}
                  bookmark={bookmark?.(item.id)}
                />
              ))}
              {!visible.length && <Empty>Нет слов в этой подборке.</Empty>}
            </section>
          );
          return (
            <>
              {teacher && entries}
              <div className="stack">
                <section className="paper stack">
                  <h2>{teacher ? 'Практика слов' : 'Вопросы и новые слова'}</h2>
                  {!teacher && (
                    <Form
                      reset
                      label="Задать вопрос"
                      run={(data, key) =>
                        api.POST('/api/v2/phrase-requests', {
                          headers: withKey(key),
                          body: { student_id, phrase: value(data, 'phrase'), ...context },
                        })
                      }
                    >
                      <Field name="phrase" label="Как это сказать?" required />
                    </Form>
                  )}
                  {questions.map((question) => (
                    <div key={question.id} className="stack">
                      <b>{question.phrase}</b>
                      <Form
                        label={teacher ? 'Ответить и сохранить' : 'Отозвать вопрос'}
                        secondary
                        run={async (data, key) => {
                          const lesson = question.lesson_id
                            ? await read(
                                api.GET('/api/v2/lessons/{lesson_id}', {
                                  params: { path: { lesson_id: question.lesson_id } },
                                }),
                              )
                            : null;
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
                        }}
                      >
                        {teacher && <Field name="term" label="Как сказать по-английски" required />}
                      </Form>
                    </div>
                  ))}
                  <Lookup
                    onPick={(term, translation) =>
                      setNotice(fillTranslation(add.current, term, translation))
                    }
                  />
                  <details ref={add}>
                    <summary>Добавить слово</summary>
                    <Form
                      label="Добавить"
                      onEdit={() => setNotice('')}
                      onDirtyChange={() => setNotice('')}
                      reset
                      run={(data, key) =>
                        api.POST('/api/v2/students/{student_id}/vocabulary', {
                          headers: withKey(key),
                          params: { path: { student_id } },
                          body: {
                            ...fields(data),
                            term: value(data, 'term'),
                            translation: value(data, 'translation'),
                            aliases: lines(value(data, 'aliases')),
                            topic: value(data, 'topic'),
                            ...context,
                          },
                        })
                      }
                    >
                      {notice && <small role="alert">{notice}</small>}
                      <WordFields />
                    </Form>
                  </details>
                  {teacher && !!items.length && (
                    <Batch
                      items={visible}
                      student_id={student_id}
                      room={room?.role === 'teacher' ? room : undefined}
                    />
                  )}
                </section>
              </div>
              {!teacher && entries}
            </>
          );
        }}
      </Remote>
    </div>
  );
}
