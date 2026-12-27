import { useRef, useState, type ReactNode } from 'react';
import { Search, Volume2 } from 'lucide-react';
import { api, read, withKey, collect, type Read } from '../../../shared/api/client';
import { useRead, useAccount } from '../../../shared/api/queries';
import { Form, Remote, Empty, Note, Field, value } from '../../../shared/ui';
import { PracticeWords, Batch } from './Training';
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
function Word({ item, bookmark }: { item: Entry; bookmark: ReactNode }) {
  const [history, setHistory] = useState(false);
  const full = useAccount().role === 'teacher' || item.own;
  const path = { entry_id: item.id };
  const [error, setError] = useState('');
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
  return (
    <article className="entry stack">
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
      <details>
        <summary>Изменить слово и примеры</summary>
        <div className="stack">
          {!item.archived && (
            <>
              <Form
                version={item.version}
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
            </>
          )}
          {full && (
            <Form
              secondary
              label={item.archived ? 'Восстановить' : 'В архив'}
              run={() =>
                api.PATCH('/api/v2/vocabulary/entries/{entry_id}', {
                  params: { path },
                  body: { expected_version: item.version, archived: !item.archived },
                })
              }
            />
          )}
        </div>
      </details>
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
async function lookup(data: FormData) {
  return read(
    api.POST('/api/v2/lexicon/lookups', {
      body: { term: value(data, 'term'), external: data.has('external') },
    }),
  );
}
function Lookup() {
  const [matches, setMatches] = useState<Awaited<ReturnType<typeof lookup>>>();
  return (
    <details>
      <summary>Подобрать перевод</summary>
      <Form
        label="Найти"
        track={false}
        refresh={false}
        run={async (data) => setMatches(await lookup(data))}
      >
        <Field required name="term" label="Английское слово" />
        <label>
          <input type="checkbox" name="external" /> Разрешить поиск этого слова во внешнем словаре
        </label>
      </Form>
      {matches &&
        (!matches.items.length ? (
          <Empty>Подсказок нет</Empty>
        ) : (
          matches.items.map((row, i) => (
            <div className="row" key={i}>
              <b>
                {row.term} {row.phonetic}
              </b>
              <p>
                {row.translation} {row.definition} {row.example}
              </p>
              <small>{row.source}</small>
            </div>
          ))
        ))}
    </details>
  );
}
export function Words({
  student_id,
  room,
  bookmark,
}: {
  student_id: number;
  room?: Live;
  bookmark?: (id: number) => ReactNode;
}) {
  const teacher = useAccount().role === 'teacher';
  const [archived, setArchived] = useState(false);
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const add = useRef<HTMLDetailsElement>(null);
  const list = useRead(
    ['words', student_id, archived],
    (signal) => vocabulary(student_id, archived, signal),
    room ? 10000 : undefined,
  );
  const context = room ? { lesson_id: room.lesson.id, lesson_version: room.lesson.version } : {};
  const empty = !archived && list.isSuccess && !list.data.items.length;
  return (
    <div className={teacher ? 'columns' : 'columns pupil-dictionary'}>
      {!teacher && (
        <section className="paper stack">
          <div className="inline between">
            <h2>Практика слов</h2>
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
            <PracticeWords student_id={student_id} />
          )}
        </section>
      )}
      <Remote query={list}>
        {({ items, questions }) => {
          const visible = items.filter((item) =>
            [item.term, item.translation, item.topic].some((text) =>
              text.toLowerCase().includes(query.trim().toLowerCase()),
            ),
          );
          const entries = (
            <section className="paper stack word-entries">
              <div className="inline between">
                <h2>
                  {!teacher && archived ? 'Архив' : 'Слова'} · {items.length}
                </h2>
                <button className="quiet" onClick={() => setArchived(!archived)}>
                  {archived ? 'Активные' : 'Архив'}
                </button>
              </div>
              <Field
                ref={search}
                name="filter"
                label="Слово, перевод или тема"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              {visible.length ? (
                visible.map((item) => <Word key={item.id} item={item} bookmark={bookmark?.(item.id)} />)
              ) : (
                <Empty>Нет слов в этой подборке.</Empty>
              )}
            </section>
          );
          return (
            <>
              {teacher && entries}
              <div className="stack">
                <section className="paper stack">
                  <h2>{room ? 'Словарь урока' : teacher ? 'Практика слов' : 'Вопросы и новые слова'}</h2>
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
                  <Lookup />
                  <details ref={add}>
                    <summary>Добавить слово</summary>
                    <Form
                      label="Добавить"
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
                      <WordFields />
                    </Form>
                  </details>
                  {room?.role === 'teacher' && !archived && <Batch items={items} room={room} />}
                  {teacher && !room && <small>Откройте словарь в уроке для выдачи упражнений.</small>}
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
