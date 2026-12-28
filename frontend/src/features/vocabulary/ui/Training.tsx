import { useState } from 'react';
import { Play } from 'lucide-react';
import { stopPronunciation } from '../model/pronunciation';
import { Dialog } from '../../../shared/ui/Dialog';
import { checkLocal, options, question, type Attempt, type Card, type Mode } from '../model/drill';
import { api, read, collect, withKey } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { local } from '../../../shared/lib/time';
import { Form, Remote, Empty, Field, value } from '../../../shared/ui';
import type { Entry } from './Words';
import { ReviewDate } from './Progress';

const modes = {
  write: 'Вписать ответ',
  choice: 'Выбрать',
  cards: 'Карточка',
  definition: 'По определению',
  context: 'В контексте',
  mixed: 'Смешанная тренировка',
};
function modeOf(value: string): Mode {
  return value === 'choice' ||
    value === 'cards' ||
    value === 'context' ||
    value === 'definition' ||
    value === 'mixed'
    ? value
    : 'write';
}
function reviewKey(card: Card) {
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

export function useReviewQueue(student_id: number, quick: boolean) {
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

export function PracticeWords({
  student_id,
  quick = false,
  launch = false,
  dictionary,
  filter,
}: {
  student_id: number;
  quick?: boolean;
  launch?: boolean;
  dictionary?: Entry[] | undefined;
  filter?: { key: string; items: Entry[] } | undefined;
}) {
  const { timezone } = useAccount();
  const [open, setOpen] = useState(false);
  // Editing a filter outside the dialog should not erase a half-typed answer.
  const [round, setRound] = useState<{ key: string; ids: Set<number> }>();
  const query = useReviewQueue(student_id, quick);
  // Start a new round only after refreshing the queue in the pupil's new local day.
  const day = local(new Date(query.dataUpdatedAt).toISOString(), timezone).slice(0, 10);
  return (
    <Remote query={query}>
      {(items) => {
        const practice = (
          <ReviewRound
            key={[student_id, quick, day, round?.key].join('/')}
            items={round ? items.filter((item) => round.ids.has(item.entry_id)) : items}
            filtered={!!round}
            pool={dictionary ?? items}
            quickStudent={quick ? student_id : undefined}
          />
        );
        if (!launch) return practice;
        const scope = filter && { key: filter.key, ids: new Set(filter.items.map((item) => item.id)) };
        const queue = scope ? items.filter((card) => scope.ids.has(card.entry_id)) : items;
        const fresh = queue.filter((card) => card.fresh).length;
        const later = (filter?.items ?? dictionary)?.flatMap((entry) => {
          const due = entry.review?.due_on;
          return due && due > day ? [due] : [];
        });
        const next = later?.sort()[0];
        return (
          <>
            <div className="review-counts">
              <span>Новых · {fresh}</span>
              <span>К повторению · {queue.length - fresh}</span>
              {!!later?.length && <span>Позже · {later.length}</span>}
            </div>
            {queue.length ? (
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => {
                  stopPronunciation();
                  setRound(scope);
                  setOpen(true);
                }}
              >
                <Play size={16} aria-hidden /> Повторить слова
              </button>
            ) : (
              <small>
                {filter ? 'В подборке нет слов на сегодня.' : 'Все слова на сегодня повторены.'}
                {next && (
                  <>
                    {' '}
                    Следующее повторение — <ReviewDate day={next} />.
                  </>
                )}
              </small>
            )}
            <Dialog title="Тренировка слов" preserve open={open} onClose={() => setOpen(false)}>
              <small>По расписанию. Первый ответ определяет дату следующего повтора.</small>
              {practice}
            </Dialog>
          </>
        );
      }}
    </Remote>
  );
}

export function FreePractice({
  items,
  selection,
  teacher,
}: {
  items: Entry[];
  selection: Entry[];
  teacher: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [deck, setDeck] = useState<Set<number>>();
  const label = teacher ? 'Предпросмотр тренировки' : 'Свободная тренировка';
  // Keep the selected IDs on close, but always render the latest allowed entries.
  const cards = items
    .filter((item) => deck?.has(item.id))
    .map((item) => ({
      ...item,
      entry_id: item.id,
      due_on: null,
    }));
  return (
    <>
      <button
        type="button"
        className="quiet"
        aria-haspopup="dialog"
        disabled={!selection.length}
        onClick={() => {
          stopPronunciation();
          setDeck(new Set(selection.map((item) => item.id)));
          setOpen(true);
        }}
      >
        {label}
      </button>
      {deck && (
        <Dialog title={label} preserve open={open} onClose={() => setOpen(false)}>
          <small>
            {teacher ? 'Результаты ученика останутся без изменений.' : 'Ответы не изменят расписание.'}
          </small>
          <ReviewRound key={[...deck].join(',')} items={cards} pool={items} free />
          <button
            type="button"
            className="link"
            onClick={() => {
              setOpen(false);
              setDeck(undefined);
            }}
          >
            Завершить тренировку
          </button>
        </Dialog>
      )}
    </>
  );
}

type Score = 'right' | 'helped' | 'wrong' | 'alternative' | 'cards';
function Summary({ results }: { results: Map<string, Score> }) {
  const count = (score: Score) => [...results.values()].filter((item) => item === score).length;
  return (
    <div className="review-counts">
      {count('cards') < results.size && (
        <>
          <span>Верно без подсказки · {count('right')}</span>
          <span>С подсказкой · {count('helped')}</span>
          <span>Нужно повторить · {count('wrong')}</span>
          {!!count('alternative') && <span>Другой верный вариант · {count('alternative')}</span>}
        </>
      )}
      {!!count('cards') && <span>Карточек с самооценкой · {count('cards')}</span>}
    </div>
  );
}

function ReviewRound({
  items,
  pool,
  quickStudent,
  free = false,
  filtered = false,
}: {
  items: Card[];
  pool: Entry[] | Card[];
  quickStudent?: number | undefined;
  free?: boolean;
  filtered?: boolean;
}) {
  const [done, setDone] = useState(() => new Map<string, Score>());
  const [format, setFormat] = useState<Mode>('write');
  const [direction, setDirection] = useState<'en' | 'ru'>('en');
  const [result, setResult] = useState('');
  const [revealed, setRevealed] = useState<string>();
  const [assisted, setAssisted] = useState(() => new Set<string>());
  const remaining = items.filter((item) => !done.has(reviewKey(item)));
  const card = remaining[0];
  const total = done.size + remaining.length;
  if (quickStudent && !card && !done.size) return <FreeCards student_id={quickStudent} />;
  if (!card || (quickStudent && done.size >= quickLimit))
    return (
      <>
        {result && <p role="status">{result}</p>}
        {free || quickStudent ? (
          <p role="status">Повторение завершено. Слов пройдено · {done.size}.</p>
        ) : (
          <Empty>
            {filtered ? 'В подборке нет слов на сегодня.' : 'Все слова на сегодня повторены.'}
          </Empty>
        )}
        {!!done.size && <Summary results={done} />}
      </>
    );
  const en = format === 'definition' || format === 'context' || direction === 'en';
  const word =
    pool.find(
      (entry) => 'id' in entry && entry.id === card.entry_id && entry.version === card.version,
    ) ?? card;
  const choices = format === 'choice' || format === 'mixed' ? options(word, pool, en) : [];
  const rotation: Attempt['mode'][] = en
    ? ['write', 'choice', 'definition', 'context']
    : ['write', 'choice'];
  let mode = format === 'mixed' ? rotation[done.size % rotation.length]! : format;
  if (
    format === 'mixed' &&
    (!question(word, mode, en).clue || (mode === 'choice' && choices.length < 2))
  )
    mode = 'write';
  const { clue, example } = question(word, mode, en);
  const id = reviewKey(card);
  const shown = revealed === id;
  return (
    <section className="word-review stack">
      {quickStudent && <h3>Повторение на сегодня</h3>}
      {result && <p role="status">{result}</p>}
      <small>
        Слов пройдено · {done.size} из {quickStudent ? Math.min(quickLimit, total) : total}
      </small>
      <details className="review-settings">
        <summary>
          {modes[format]} · {en ? 'Английский' : 'Русский'}
        </summary>
        <div className="review-options">
          <label>
            Режим
            <select
              value={format}
              onChange={(event) => {
                setFormat(modeOf(event.target.value));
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
          {format !== 'context' && format !== 'definition' && (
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
      {format === 'mixed' && <small>{modes[mode]}</small>}
      {!clue || (mode === 'choice' && choices.length < 2) ? (
        <>
          <p>
            {!clue
              ? 'Для этого слова нет подходящей подсказки.'
              : 'Для выбора нужны разные варианты ответа.'}
          </p>
          <button type="button" className="quiet" onClick={() => setFormat('write')}>
            Вписать ответ
          </button>
        </>
      ) : (
        <Form
          key={id + mode + direction}
          label="Проверить"
          disabled={mode === 'cards' && !shown}
          refresh={!free}
          reset
          run={async (form, key) => {
            const answer = value(form, 'answer');
            const helped = assisted.has(id) && mode !== 'cards';
            const feedback = free
              ? checkLocal(card, pool, mode, en, answer)
              : await read(
                  api.POST('/api/v2/vocabulary/review-attempts', {
                    headers: withKey(key),
                    body: {
                      entry_id: card.entry_id,
                      expected_version: card.version,
                      meaning_version: card.meaning_version,
                      mode,
                      direction: en ? 'en' : 'ru',
                      answer,
                      assisted: helped,
                      example_index: example,
                    },
                  }),
                );
            const score =
              mode === 'cards'
                ? 'cards'
                : feedback.alternative
                  ? 'alternative'
                  : !feedback.correct
                    ? 'wrong'
                    : helped
                      ? 'helped'
                      : 'right';
            setDone((current) => new Map(current).set(id, score));
            setResult(
              (feedback.alternative
                ? 'Верный вариант'
                : feedback.correct
                  ? 'Верно'
                  : 'typo' in feedback && feedback.typo
                    ? 'Похоже на опечатку'
                    : 'Нужно повторить') +
                ' · ' +
                card.term +
                ' — ' +
                card.translation +
                ('due_on' in feedback ? ' · Повтор ' + feedback.due_on : ''),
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
            shown && (
              <label>
                Самооценка
                <select name="answer" required defaultValue="">
                  <option disabled value="">
                    Выберите ответ
                  </option>
                  <option value="yes">Помню</option>
                  <option value="no">Ещё раз</option>
                </select>
              </label>
            )
          ) : (
            <Field
              name="answer"
              label="Ваш ответ"
              required
              maxLength={500}
              autoComplete="off"
              data-autofocus
            />
          )}
          {shown ? (
            <b>{en ? card.term : card.translation}</b>
          ) : (
            <button
              type="button"
              className="link"
              onClick={() => {
                setRevealed(id);
                setAssisted((previous) => new Set(previous).add(id));
              }}
            >
              Показать ответ
            </button>
          )}
        </Form>
      )}
    </section>
  );
}
