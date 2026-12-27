import { useState } from 'react';
import { api, read, collect, withKey, RequestError, type Body } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { local } from '../../../shared/lib/time';
import { Form, Remote, Empty, Field, value } from '../../../shared/ui';
import type { Entry, Live } from './Words';

type BatchInput = Body<'/api/v2/vocabulary/exercise-batches'>;
export function Batch({ items, room }: { items: Entry[]; room: Extract<Live, { role: 'teacher' }> }) {
  const [preview, setPreview] = useState<BatchInput>();
  const [result, setResult] = useState<{ created: number; lesson_id: number | null }>();
  const { lesson } = room;
  const [target, setTarget] = useState<'homework' | 'warmup'>('warmup');
  return (
    <section className="stack">
      <h3>Упражнения из слов</h3>
      <Form
        refresh={false}
        label="Предпросмотр упражнений"
        onEdit={() => {
          setResult(undefined);
          setPreview(undefined);
        }}
        run={async (data) => {
          const source = value(data, 'source');
          const body: Body<'/api/v2/vocabulary/exercise-previews'> = {
            lesson_id: lesson.id,
            lesson_version: lesson.version,
            material_id: lesson.material_id,
            expected_version: lesson.material_version,
            student_id: lesson.student_id,
            words: items
              .filter((item) => data.has('word' + item.id))
              .map(({ id, version }) => ({ id, version })),
            source: source === 'context' || source === 'definition' ? source : 'translation',
            target,
            due: value(data, 'due') || null,
          };
          const result = await read(api.POST('/api/v2/vocabulary/exercise-previews', { body }));
          setPreview({ ...body, confirmed: result.preview });
        }}
      >
        <label>
          По чему вспомнить
          <select name="source">
            <option value="translation">Перевод</option>
            <option value="definition">Определение</option>
            <option value="context">Пример</option>
          </select>
        </label>
        <label>
          Куда добавить
          <select
            value={target}
            onChange={(event) => setTarget(event.target.value === 'homework' ? 'homework' : 'warmup')}
          >
            <option value="warmup">В разминку</option>
            <option value="homework">На дом</option>
          </select>
        </label>
        {target === 'homework' && <Field name="due" label="Срок" type="date" />}
        <small>Выберите до 20 слов</small>
        {items.map((item) => (
          <label key={item.id}>
            <input type="checkbox" name={'word' + item.id} />
            {item.term} · {item.translation}
          </label>
        ))}
      </Form>
      {preview && (
        <Form
          label="Подтвердить выдачу"
          run={async (_, key) => {
            try {
              const result = await read(
                api.POST('/api/v2/vocabulary/exercise-batches', {
                  body: preview,
                  headers: withKey(key),
                }),
              );
              setResult(result);
              setPreview(undefined);
            } catch (error) {
              if (error instanceof RequestError && error.code === 'vocabulary.preview_changed') {
                const { confirmed, ...request } = preview;
                void confirmed;
                const next = await read(
                  api.POST('/api/v2/vocabulary/exercise-previews', { body: request }),
                );
                setPreview({ ...request, confirmed: next.preview });
              }
              throw error;
            }
          }}
        >
          {preview.confirmed.map((prompt, i) => (
            <p key={i}>
              {prompt.prompt}
              <br />
              {prompt.accepted.join(' · ')}
            </p>
          ))}
        </Form>
      )}
      {result && (
        <p role="status">
          Добавлено упражнений · {result.created}{' '}
          {result.lesson_id && <a href={'#lesson/' + result.lesson_id}>К уроку</a>}
        </p>
      )}
    </section>
  );
}

const modes = {
  write: 'Вписать ответ',
  choice: 'Выбрать',
  cards: 'Карточка',
  definition: 'По определению',
  context: 'В контексте',
};
type Review = Body<'/api/v2/vocabulary/review-attempts'>;
function modeOf(value: string): Review['mode'] {
  return value === 'choice' || value === 'cards' || value === 'context' || value === 'definition'
    ? value
    : 'write';
}
function reviewKey(card: Pick<Review, 'entry_id' | 'meaning_version'> & { due_on: string | null }) {
  // A tab can outlive a review interval, even when the meaning stays the same.
  return [card.entry_id, card.meaning_version, card.due_on].join('/');
}
const quickLimit = 5;
export function QuickWords({ student_id }: { student_id: number }) {
  return (
    <main className="reading stack">
      <a href="#today">← Сегодня</a>
      <h1>У меня пять минут</h1>
      <section className="paper stack">
        <PracticeWords student_id={student_id} quick />
      </section>
      <a href="#words">Перейти в словарь</a>
    </main>
  );
}

function FreeCards({ student_id }: { student_id: number }) {
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const words = useRead(['free-cards', student_id], (signal) =>
    read(
      api.GET('/api/v2/students/{student_id}/vocabulary', {
        signal,
        params: { path: { student_id }, query: { limit: quickLimit } },
      }),
    ),
  );
  return (
    <Remote query={words}>
      {({ items }) => {
        const card = items[index];
        if (!card)
          return (
            <Empty>
              {items.length
                ? 'Повторение завершено.'
                : 'Добавьте слово в словарь, чтобы начать повторение.'}
            </Empty>
          );
        return (
          <>
            <small>План на сегодня выполнен. Эти карточки не меняют расписание.</small>
            <b>
              {index + 1} из {items.length}
            </b>
            <p className="phrase">{card.translation}</p>
            {revealed ? (
              <>
                <strong>{card.term}</strong>
                <button
                  onClick={() => {
                    setIndex(index + 1);
                    setRevealed(false);
                  }}
                >
                  {index + 1 === items.length ? 'Завершить' : 'Дальше'}
                </button>
              </>
            ) : (
              <button onClick={() => setRevealed(true)}>Показать ответ</button>
            )}
          </>
        );
      }}
    </Remote>
  );
}

function useReviewQueue(student_id: number, quick: boolean) {
  return useRead(['reviews', student_id, quick], async (signal) =>
    quick
      ? (
          await read(
            api.GET('/api/v2/students/{student_id}/reviews', {
              signal,
              params: { path: { student_id }, query: { limit: quickLimit } },
            }),
          )
        ).items
      : collect((cursor) =>
          read(
            api.GET('/api/v2/students/{student_id}/reviews', {
              params: { path: { student_id }, query: cursor ? { cursor } : {} },
              signal,
            }),
          ),
        ),
  );
}

export function PracticeWords({ student_id, quick = false }: { student_id: number; quick?: boolean }) {
  const { timezone } = useAccount();
  const query = useReviewQueue(student_id, quick);
  // Start a new round only after refreshing the queue in the pupil's new local day.
  const day = local(new Date(query.dataUpdatedAt).toISOString(), timezone).slice(0, 10);
  return (
    <ReviewRound
      key={[student_id, quick, day].join('/')}
      student_id={student_id}
      quick={quick}
      query={query}
    />
  );
}

function ReviewRound({
  student_id,
  quick,
  query,
}: {
  student_id: number;
  quick: boolean;
  query: ReturnType<typeof useReviewQueue>;
}) {
  const [done, setDone] = useState(() => new Set<string>());
  const [mode, setMode] = useState<Review['mode']>('write');
  const [direction, setDirection] = useState<'en' | 'ru'>('en');
  const [result, setResult] = useState('');
  const [revealed, setRevealed] = useState<string>();
  const [assisted, setAssisted] = useState(() => new Set<string>());
  return (
    <section className="word-review stack">
      <h3>Повторение на сегодня</h3>
      {result && <p role="status">{result}</p>}
      <Remote query={query}>
        {(items) => {
          const remaining = items.filter((item) => !done.has(reviewKey(item)));
          const card = remaining[0];
          const total = done.size + remaining.length;
          if (quick && !card && !done.size) return <FreeCards student_id={student_id} />;
          if (quick && (!card || done.size >= quickLimit))
            return <p role="status">Повторение завершено. Слов пройдено · {done.size}.</p>;
          if (!card) return <Empty>Все слова на сегодня повторены.</Empty>;
          const en = mode === 'definition' || mode === 'context' || direction === 'en';
          const example = card.examples.findIndex((example) =>
            example.toLowerCase().includes(card.term.toLowerCase()),
          );
          const context = card.examples[example]?.replace(
            new RegExp(card.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
            '___',
          );
          const clue =
            mode === 'definition'
              ? card.definition
              : mode === 'context'
                ? context
                : en
                  ? card.translation
                  : card.term;
          const choices = Array.from(
            new Set(remaining.slice(0, 4).map((item) => (en ? item.term : item.translation))),
          ).sort();
          return (
            <>
              <small>
                Слов пройдено · {done.size} из {quick ? Math.min(quickLimit, total) : total}
              </small>
              <details className="review-settings">
                <summary>
                  {modes[mode]} · {en ? 'Английский' : 'Русский'}
                </summary>
                <div className="review-options">
                  <label>
                    Режим
                    <select
                      value={mode}
                      onChange={(event) => {
                        setMode(modeOf(event.target.value));
                        setRevealed(undefined);
                      }}
                    >
                      {Object.entries(modes).map(([id, title]) => (
                        <option key={id} value={id}>
                          {title}
                        </option>
                      ))}
                    </select>
                  </label>
                  {mode !== 'context' && mode !== 'definition' && (
                    <label>
                      Язык ответа
                      <select
                        value={direction}
                        onChange={(event) => {
                          setDirection(event.target.value === 'ru' ? 'ru' : 'en');
                          setRevealed(undefined);
                        }}
                      >
                        <option value="en">Английский</option>
                        <option value="ru">Русский</option>
                      </select>
                    </label>
                  )}
                </div>
              </details>
              {!clue ? (
                <p>Для этого слова выберите другой режим.</p>
              ) : (
                <Form
                  key={reviewKey(card) + mode + direction}
                  label="Проверить"
                  reset
                  run={async (form, key) => {
                    const feedback = await read(
                      api.POST('/api/v2/vocabulary/review-attempts', {
                        headers: withKey(key),
                        body: {
                          entry_id: card.entry_id,
                          expected_version: card.version,
                          meaning_version: card.meaning_version,
                          mode,
                          direction: en ? 'en' : 'ru',
                          answer: value(form, 'answer'),
                          assisted: assisted.has(reviewKey(card)) && mode !== 'cards',
                          example_index: mode === 'context' ? example : null,
                        },
                      }),
                    );
                    setDone((current) => new Set(current).add(reviewKey(card)));
                    setResult(
                      (feedback.alternative
                        ? 'Верный вариант'
                        : feedback.correct
                          ? 'Верно'
                          : feedback.typo
                            ? 'Похоже на опечатку'
                            : 'Нужно повторить') +
                        ' · ' +
                        card.term +
                        ' — ' +
                        card.translation +
                        ' · ' +
                        feedback.due_on,
                    );
                    setRevealed(undefined);
                  }}
                >
                  <p className="phrase">{clue}</p>
                  {mode === 'choice' ? (
                    choices.map((item) => (
                      <label key={item}>
                        <input type="radio" name="answer" required value={item} />
                        {item}
                      </label>
                    ))
                  ) : mode === 'cards' ? (
                    <label>
                      Самооценка
                      <select name="answer">
                        <option value="yes">Помню</option>
                        <option value="no">Ещё раз</option>
                      </select>
                    </label>
                  ) : (
                    <Field name="answer" label="Ваш ответ" required />
                  )}
                  {revealed === reviewKey(card) ? (
                    <b>{en ? card.term : card.translation}</b>
                  ) : (
                    <button
                      type="button"
                      className="link"
                      onClick={() => {
                        const key = reviewKey(card);
                        setRevealed(key);
                        setAssisted((previous) => new Set(previous).add(key));
                      }}
                    >
                      Показать ответ
                    </button>
                  )}
                </Form>
              )}
            </>
          );
        }}
      </Remote>
    </section>
  );
}
