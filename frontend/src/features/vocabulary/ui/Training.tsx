import { tr } from '../../../shared/i18n';
import { useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Lightbulb, Play, RotateCcw } from 'lucide-react';
import { stopPronunciation } from '../model/pronunciation';
import { Dialog } from '../../../shared/ui/Dialog';
import { checkLocal, options, question, type Attempt, type Card, type Mode } from '../model/drill';
import { api, read, collect, RequestError, withKey } from '../../../shared/api/client';
import { useAccount, useRead } from '../../../shared/api/queries';
import { local } from '../../../shared/lib/time';
import { go } from '../../../shared/lib/navigation';
import { Form, Remote, Empty, Field, value } from '../../../shared/ui';
import type { Entry } from './Words';
import { ReviewDate } from './Progress';
import { Pronounce } from './Pronounce';
import { WordGuide } from './WordGuide';
import './Training.css';

const modes = {
  write: tr('Вписать ответ'),
  choice: tr('Выбрать'),
  cards: tr('Карточка'),
  definition: tr('По определению'),
  context: tr('В контексте'),
  mixed: tr('Смешанная тренировка'),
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
type QuickProps = { student_id: number; mascot?: ReactNode };

export function QuickWords({ student_id, mascot }: QuickProps) {
  return (
    <main className="reading stack">
      <h1>{tr('У меня пять минут')}</h1>
      <Dialog title={tr('Тренировка слов')} preserve onClose={() => go('words')}>
        <PracticeWords student_id={student_id} quick mascot={mascot} />
        <div className="quick-exits">
          <a href="#today">{tr('← Сегодня')}</a>
          <a href="#words">{tr('Перейти в словарь')}</a>
        </div>
      </Dialog>
    </main>
  );
}

function QuickProgress({
  title,
  count,
  total,
  mascot,
}: {
  title: string;
  count: number;
  total: number;
  mascot?: ReactNode;
}) {
  return (
    <div className="quick-progress">
      <div>
        <div className="inline between">
          <strong>{title}</strong>
          <small>
            {tr('Слов пройдено · ')}
            {count}
            {tr(' из ')}
            {total}
          </small>
        </div>
        <progress aria-label={title} value={count} max={total} />
      </div>
      {mascot}
    </div>
  );
}

function AnswerDetails({
  word,
  example,
}: {
  word: Pick<Card, 'term' | 'translation' | 'definition' | 'examples' | 'aliases'>;
  example?: number | null;
}) {
  const examples = [...(word.examples ?? [])];
  if (example) examples.unshift(...examples.splice(example, 1));
  return (
    <div className="quick-solution">
      <div className="voc-spoken">
        <strong lang="en">{word.term}</strong>
        <Pronounce term={word.term} />
      </div>
      <p>{word.translation}</p>
      {!!word.aliases?.length && (
        <small>
          {tr('Другие варианты · ')}
          {word.aliases.join(', ')}
        </small>
      )}
      {word.definition && <p lang="en">{word.definition}</p>}
      {examples[0] && <p lang="en">{examples[0]}</p>}
      {examples.length > 1 && (
        <details>
          <summary>
            {tr('Ещё примеры · ')}
            {examples.length - 1}
          </summary>
          {examples.slice(1).map((text, i) => (
            <p key={i} lang="en">
              {text}
            </p>
          ))}
        </details>
      )}
      <WordGuide term={word.term} />
    </div>
  );
}

function FreeCards({ student_id, mascot }: QuickProps) {
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState<string>();
  const words = useQuickDictionary(student_id, false);
  return (
    <Remote query={words}>
      {(entries) => {
        const items = entries
          .filter((entry) => !entry.archived && entry.translation.trim())
          .slice(0, quickLimit);
        const card = items[index];
        if (!items.length)
          return (
            <Empty>
              {entries.length
                ? tr('Добавьте перевод в словаре, чтобы начать повторение.')
                : tr('Добавьте слово в словарь, чтобы начать повторение.')}
            </Empty>
          );
        if (!card)
          return (
            <>
              <QuickProgress
                title={tr('Итоги')}
                count={items.length}
                total={items.length}
                mascot={mascot}
              />
              <p role="status">{tr('Повторение завершено.')}</p>
              <button type="button" autoFocus onClick={() => setIndex(0)}>
                {tr('Повторить ещё раз')}
              </button>
            </>
          );
        const key = [card.id, card.version].join('/');
        return (
          <>
            <QuickProgress title={tr('Карточки')} count={index} total={items.length} mascot={mascot} />
            <small>{tr('План на сегодня выполнен. Эти карточки не меняют расписание.')}</small>
            {revealed === key ? (
              <>
                <AnswerDetails word={card} />
                <button
                  type="button"
                  autoFocus
                  data-autofocus
                  onClick={() => {
                    setIndex(index + 1);
                    setRevealed(undefined);
                  }}
                >
                  {index + 1 === items.length ? tr('Завершить') : tr('Дальше')}
                </button>
              </>
            ) : (
              <>
                <div className="quick-prompt" aria-live="polite">
                  <small>{tr('Вспомните перевод на английском')}</small>
                  <p className="phrase">{card.translation}</p>
                </div>
                <button type="button" autoFocus data-autofocus onClick={() => setRevealed(key)}>
                  {tr('Показать ответ')}
                </button>
              </>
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
  mascot,
  quick = false,
  launch = false,
  dictionary,
  filter,
}: QuickProps & {
  quick?: boolean;
  launch?: boolean;
  dictionary?: Entry[] | undefined;
  filter?: { key: string; items: Entry[] } | undefined;
}) {
  const { timezone } = useAccount();
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  // Editing a filter outside the dialog should not erase a half-typed answer.
  const [round, setRound] = useState<{ key: string; ids: Set<number> }>();
  const query = useReviewQueue(student_id, quick);
  const words = useQuickDictionary(student_id, quick);
  // Start a new round only after refreshing the queue in the pupil's new local day.
  const day = local(new Date(query.dataUpdatedAt).toISOString(), timezone).slice(0, 10);
  return (
    <Remote query={query}>
      {(items) => {
        const practice = (pool: Entry[] | Card[]) => (
          <ReviewRound
            key={[student_id, quick, day, round?.key, session].join('/')}
            items={round ? items.filter((item) => round.ids.has(item.entry_id)) : items}
            filtered={!!round}
            pool={pool}
            quickStudent={quick ? student_id : undefined}
            mascot={mascot}
            restart={async () => {
              const next = await query.refetch();
              if (next.isSuccess) setSession((value) => value + 1);
            }}
          />
        );
        if (quick) return <Remote query={words}>{practice}</Remote>;
        if (!launch) return practice(dictionary ?? items);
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
              <span>
                {tr('Новых · ')}
                {fresh}
              </span>
              <span>
                {tr('К повторению · ')}
                {queue.length - fresh}
              </span>
              {!!later?.length && (
                <span>
                  {tr('Позже · ')}
                  {later.length}
                </span>
              )}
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
                <Play size={16} aria-hidden />
                {tr(' Повторить слова')}
              </button>
            ) : (
              <small>
                {filter ? tr('В подборке нет слов на сегодня.') : tr('Все слова на сегодня повторены.')}
                {next && (
                  <>
                    {' '}
                    {tr('Следующее повторение — ')}
                    <ReviewDate day={next} />.
                  </>
                )}
              </small>
            )}
            <Dialog title={tr('Тренировка слов')} preserve open={open} onClose={() => setOpen(false)}>
              <small>{tr('По расписанию. Первый ответ определяет дату следующего повтора.')}</small>
              {practice(dictionary ?? items)}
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
  const label = teacher ? tr('Предпросмотр тренировки') : tr('Свободная тренировка');
  const available = selection.filter((item) => item.translation.trim());
  // Keep the selected IDs on close, but always render the latest allowed entries.
  const cards = items
    .filter((item) => item.translation.trim() && deck?.has(item.id))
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
        disabled={!available.length}
        onClick={() => {
          stopPronunciation();
          setDeck(new Set(available.map((item) => item.id)));
          setOpen(true);
        }}
      >
        {label}
      </button>
      {available.length < selection.length && (
        <small>{tr('В тренировку попадут только слова с переводом.')}</small>
      )}
      {deck && (
        <Dialog title={label} preserve open={open} onClose={() => setOpen(false)}>
          <small>
            {teacher
              ? tr('Результаты ученика останутся без изменений.')
              : tr('Ответы не изменят расписание.')}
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
            {tr('Завершить тренировку')}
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
          <span>
            {tr('Верно без подсказки · ')}
            {count('right')}
          </span>
          <span>
            {tr('С подсказкой · ')}
            {count('helped')}
          </span>
          <span>
            {tr('Нужно повторить · ')}
            {count('wrong')}
          </span>
          {!!count('alternative') && (
            <span>
              {tr('Другой верный вариант · ')}
              {count('alternative')}
            </span>
          )}
        </>
      )}
      {!!count('cards') && (
        <span>
          {tr('Карточек с самооценкой · ')}
          {count('cards')}
        </span>
      )}
    </div>
  );
}

function instruction(mode: Attempt['mode'], en: boolean) {
  if (mode === 'definition') return tr('Какое слово описано?');
  if (mode === 'context') return tr('Вставьте слово или фразу');
  const language = en ? tr('английском') : tr('русском');
  if (mode === 'choice') return tr('Выберите ответ на ') + language;
  return (mode === 'cards' ? tr('Вспомните') : tr('Напишите')) + tr(' перевод на ') + language;
}

function hintFor(answer: string) {
  let first = true;
  return answer.replace(/[\p{L}\p{N}]/gu, (char) => {
    if (!first) return '·';
    first = false;
    return char;
  });
}

function useQuickDictionary(student_id: number, enabled: boolean) {
  // Only PracticeWords fetches the complete dictionary. The queue contains neither
  // accepted aliases nor distractors from words that are not due today.
  return useRead(
    ['quick-repeat', student_id],
    (signal) =>
      collect((cursor) =>
        read(
          api.GET('/api/v2/students/{student_id}/vocabulary', {
            signal,
            params: { path: { student_id }, query: cursor ? { cursor, limit: 100 } : { limit: 100 } },
          }),
        ),
      ),
    undefined,
    enabled,
  );
}

function ReviewNotes({
  student_id,
  entry,
  version,
  example,
  correct,
  children,
}: {
  student_id: number;
  entry: number;
  version: number;
  example: number | null;
  correct: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const words = useQuickDictionary(student_id, false);
  return (
    <Remote query={words}>
      {(entries) => {
        const word = entries.find(
          (item) =>
            item.id === entry && item.version === version && !item.archived && item.translation.trim(),
        );
        if (!word) return <small>{tr('Слово изменилось или больше недоступно.')}</small>;
        return (
          <div className="quick-feedback" data-correct={correct}>
            {children}
            <button className="link" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? tr('Свернуть разбор') : tr('Разобрать слово')}
            </button>
            {open && <AnswerDetails word={word} example={example} />}
          </div>
        );
      }}
    </Remote>
  );
}

function Reinforcement({
  student_id,
  mascot,
  versions,
}: QuickProps & { versions: Map<number, number> }) {
  const words = useQuickDictionary(student_id, false);
  return (
    <Remote query={words}>
      {(entries) => {
        const items = entries
          .filter(
            (entry) =>
              !entry.archived && entry.translation.trim() && versions.get(entry.id) === entry.version,
          )
          .map((entry) => ({ ...entry, entry_id: entry.id, due_on: null }));
        return (
          <>
            {items.length < versions.size && (
              <p role="status">{tr('Изменённые и недоступные слова пропущены.')}</p>
            )}
            {!!items.length && (
              <ReviewRound items={items} pool={entries} free quickStudent={student_id} mascot={mascot} />
            )}
          </>
        );
      }}
    </Remote>
  );
}

function ReviewRound({
  items,
  pool: entries,
  quickStudent,
  mascot,
  restart,
  free = false,
  filtered = false,
}: {
  items: Card[];
  pool: Entry[] | Card[];
  quickStudent?: number | undefined;
  mascot?: ReactNode;
  restart?: () => Promise<void>;
  free?: boolean;
  filtered?: boolean;
}) {
  const pool = entries.filter(
    (entry) => !('archived' in entry && entry.archived) && entry.translation.trim(),
  );
  const [done, setDone] = useState(() => new Map<string, Score>());
  const [format, setFormat] = useState<Mode>('write');
  const [direction, setDirection] = useState<'en' | 'ru'>('en');
  const [result, setResult] = useState<ReactNode>();
  const [repeats, setRepeats] = useState(() => new Map<number, number>());
  const [repeating, setRepeating] = useState(false);
  const [skipped, setSkipped] = useState<string>();
  const [revealed, setRevealed] = useState<string>();
  const [assisted, setAssisted] = useState(() => new Set<string>());
  // A committed request can leave the queue before we receive its response.
  // Keep the Form (and its exact retry) only while the same word is still visible.
  const [pending, setPending] = useState<
    Pick<Card, 'entry_id' | 'version' | 'meaning_version' | 'due_on'> & Pick<Attempt, 'mode'>
  >();
  function currentEntry(item: Pick<Card, 'entry_id' | 'version' | 'meaning_version'>) {
    return pool.find(
      (entry) =>
        'id' in entry &&
        entry.id === item.entry_id &&
        entry.version === item.version &&
        entry.meaning_version === item.meaning_version,
    );
  }
  const remaining = items.filter(
    (item) => !done.has(reviewKey(item)) && (!quickStudent || currentEntry(item)),
  );
  const retained = pending && currentEntry(pending);
  if (pending && !retained)
    return (
      <>
        <p role="status">{tr('Слово изменилось или больше недоступно.')}</p>
        <button type="button" onClick={() => setPending(undefined)}>
          {tr('Продолжить')}
        </button>
      </>
    );
  const card = pending && retained ? { ...retained, ...pending } : remaining[0];
  const total =
    done.size +
    remaining.length +
    Number(!!pending && !remaining.some((item) => item.entry_id === pending.entry_id));
  if (quickStudent && repeating)
    return (
      <>
        <Reinforcement student_id={quickStudent} mascot={mascot} versions={repeats} />
        <button type="button" className="link" onClick={() => setRepeating(false)}>
          {tr('К итогам тренировки')}
        </button>
      </>
    );
  if (quickStudent && !free && !card && !done.size)
    return <FreeCards student_id={quickStudent} mascot={mascot} />;
  if (!card || (quickStudent && done.size >= quickLimit))
    return (
      <>
        {quickStudent && (
          <QuickProgress
            title={free ? tr('Закрепление') : tr('Итоги')}
            count={done.size}
            total={done.size}
            mascot={mascot}
          />
        )}
        {result}
        {free || quickStudent ? (
          <p role="status">
            {tr('Повторение завершено. Слов пройдено · ')}
            {done.size}.
          </p>
        ) : (
          <Empty>
            {filtered ? tr('В подборке нет слов на сегодня.') : tr('Все слова на сегодня повторены.')}
          </Empty>
        )}
        {!!done.size && <Summary results={done} />}
        {quickStudent && (
          <>
            <small>
              {free
                ? tr('Расписание осталось прежним.')
                : tr('Первые ответы сохранены. Закрепление не меняет расписание.')}
            </small>
            {!!repeats.size && (
              <button type="button" autoFocus onClick={() => setRepeating(true)}>
                <RotateCcw size={16} aria-hidden />
                {tr(' Закрепить слова · ')}
                {repeats.size}
              </button>
            )}
            {restart && (
              <button
                type="button"
                className={repeats.size ? 'quiet' : ''}
                autoFocus={!repeats.size}
                onClick={restart}
              >
                {tr('Новая тренировка')}
              </button>
            )}
          </>
        )}
      </>
    );
  const en = format === 'definition' || format === 'context' || direction === 'en';
  const word = currentEntry(card) ?? card;
  const choices =
    format === 'choice' || format === 'mixed' || (quickStudent && format === 'write')
      ? options(word, pool, en)
      : [];
  const rotation: Attempt['mode'][] = en
    ? ['write', 'choice', 'definition', 'context']
    : ['write', 'choice'];
  let mode = format === 'mixed' ? rotation[done.size % rotation.length]! : format;
  if (
    format === 'mixed' &&
    (!question(word, mode, en).clue || (mode === 'choice' && choices.length < 2))
  )
    mode = 'write';
  if (pending) mode = pending.mode;
  const { clue, example } = question(word, mode, en);
  const id = reviewKey(card);
  const formKey = id + mode + direction;
  const skip = skipped === formKey;
  const shown = revealed === id;
  const solution = en ? card.term : card.translation;
  const hint = hintFor(solution);
  const helped = assisted.has(id) && mode !== 'cards';
  const repeat = quickStudent && free;
  function help(reveal: boolean) {
    if (reveal) setRevealed(id);
    setAssisted((previous) => new Set(previous).add(id));
  }
  return (
    <section className={'word-review stack' + (quickStudent ? ' quick-review' : '')}>
      {quickStudent ? (
        <QuickProgress
          title={repeat ? tr('Закрепление') : tr('По расписанию')}
          count={done.size}
          total={Math.min(quickLimit, total)}
          mascot={mascot}
        />
      ) : (
        <small>
          {tr('Слов пройдено · ')}
          {done.size}
          {tr(' из ')}
          {total}
        </small>
      )}
      {result}
      {repeat ? (
        <small>{tr('Напишите ещё раз без подсказки. Этот круг не меняет расписание.')}</small>
      ) : (
        <details className="review-settings">
          <summary>
            {modes[format]} · {en ? tr('Английский') : tr('Русский')}
          </summary>
          <div className="review-options">
            <label>
              {tr('Режим')}
              <select
                disabled={!!pending}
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
                {tr('Язык ответа')}
                <select
                  disabled={!!pending}
                  value={direction}
                  onChange={(event) => {
                    setDirection(event.target.value === 'ru' ? 'ru' : 'en');
                    setRevealed(undefined);
                  }}
                >
                  <option value="en">{tr('Английский')}</option>
                  <option value="ru">{tr('Русский')}</option>
                </select>
              </label>
            )}
          </div>
        </details>
      )}
      {format === 'mixed' && <small>{modes[mode]}</small>}
      {!pending && (!clue || (mode === 'choice' && choices.length < 2)) ? (
        <>
          <p>
            {!clue
              ? tr('Для этого слова нет подходящей подсказки.')
              : tr('Для выбора нужны разные варианты ответа.')}
          </p>
          <button type="button" className="quiet" onClick={() => setFormat('write')}>
            {tr('Вписать ответ')}
          </button>
        </>
      ) : (
        <Form
          key={formKey}
          onEdit={() => setSkipped(undefined)}
          label={tr('Проверить')}
          disabled={mode === 'cards' && !shown}
          actions={
            quickStudent &&
            !pending &&
            mode !== 'cards' && (
              <button
                type="submit"
                className="link"
                // Allow the empty answer both on this submit and on a lost-response retry.
                onClick={() => flushSync(() => setSkipped(formKey))}
              >
                {tr('Не знаю')}
              </button>
            )
          }
          refresh={!free}
          reset
          run={async (form, key) => {
            const answer = skip ? '' : value(form, 'answer');
            if (quickStudent && !free) {
              const { entry_id, version, meaning_version, due_on } = card;
              setPending({ entry_id, version, meaning_version, due_on, mode });
            }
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
                ).catch((error: unknown) => {
                  if (error instanceof RequestError && !error.uncertain) setPending(undefined);
                  throw error;
                });
            setPending(undefined);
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
            if (
              quickStudent &&
              !free &&
              !feedback.alternative &&
              (!feedback.correct || helped || (mode === 'choice' && 'fresh' in card && card.fresh))
            ) {
              setRepeats((current) => new Map(current).set(card.entry_id, card.version));
            }
            if (quickStudent && feedback.correct) window.dispatchEvent(new Event('answer-correct'));
            const verdict = feedback.alternative
              ? tr('Верный вариант')
              : feedback.correct
                ? helped
                  ? tr('Верно с подсказкой')
                  : tr('Верно')
                : 'typo' in feedback && feedback.typo
                  ? tr('Похоже на опечатку')
                  : tr('Нужно повторить');
            const status = (
              <div role="status">
                <p>
                  {verdict} · {card.term} — {card.translation}
                </p>
                {quickStudent &&
                  !feedback.correct &&
                  answer &&
                  mode !== 'choice' &&
                  mode !== 'cards' && (
                    <small>
                      {tr('Ваш ответ · ')}
                      {answer}
                    </small>
                  )}
                {'due_on' in feedback && typeof feedback.due_on === 'string' && (
                  <small>
                    {tr('Следующее повторение — ')}
                    <ReviewDate day={feedback.due_on} />
                  </small>
                )}
              </div>
            );
            setResult(
              quickStudent ? (
                <ReviewNotes
                  key={id}
                  student_id={quickStudent}
                  entry={card.entry_id}
                  version={card.version}
                  example={example}
                  correct={feedback.correct}
                >
                  {status}
                </ReviewNotes>
              ) : (
                status
              ),
            );
            setRevealed(undefined);
          }}
        >
          {quickStudent ? (
            <div className="quick-prompt" aria-live="polite">
              <small>{instruction(mode, en)}</small>
              <p
                className="phrase"
                lang={example !== null || mode === 'definition' || !en ? 'en' : 'ru'}
              >
                {clue}
              </p>
              {helped && !shown && hint !== solution && <strong lang={en ? 'en' : 'ru'}>{hint}</strong>}
            </div>
          ) : (
            <p className="phrase">{clue}</p>
          )}
          {mode === 'choice' ? (
            choices.map((item, index) => (
              <label key={item}>
                <input
                  type="radio"
                  name="answer"
                  disabled={!!pending}
                  required={!skip}
                  value={item}
                  autoFocus={!!quickStudent && !index}
                />
                <span lang={en ? 'en' : 'ru'}>{item}</span>
              </label>
            ))
          ) : mode === 'cards' ? (
            shown && (
              <label>
                {tr('Самооценка')}
                <select
                  name="answer"
                  required
                  disabled={!!pending}
                  defaultValue=""
                  autoFocus={!!quickStudent}
                >
                  <option disabled value="">
                    {tr('Выберите ответ')}
                  </option>
                  <option value="yes">{tr('Помню')}</option>
                  <option value="no">{tr('Ещё раз')}</option>
                </select>
              </label>
            )
          ) : (
            <Field
              name="answer"
              label={quickStudent ? '' : tr('Ваш ответ')}
              aria-label={tr('Ваш ответ')}
              placeholder={quickStudent ? tr('Ваш ответ') : undefined}
              readOnly={!!pending}
              required={!skip}
              maxLength={500}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              enterKeyHint="done"
              spellCheck={false}
              lang={en ? 'en' : 'ru'}
              pattern={skip ? undefined : '.*\\S.*'}
              autoFocus={!!quickStudent}
              data-autofocus
            />
          )}
          {!repeat &&
            !pending &&
            (shown ? (
              quickStudent ? (
                <AnswerDetails word={word} example={example} />
              ) : (
                <b>{solution}</b>
              )
            ) : (
              <div className="quick-help">
                {quickStudent && mode !== 'cards' && !helped && hint !== solution && (
                  <button
                    type="button"
                    className="link"
                    onClick={(event) => {
                      help(false);
                      event.currentTarget.form
                        ?.querySelector<HTMLElement>('input[name="answer"]')
                        ?.focus();
                    }}
                  >
                    <Lightbulb size={16} aria-hidden />
                    {tr(' Подсказка')}
                  </button>
                )}
                <button
                  type="button"
                  className="link"
                  autoFocus={!!quickStudent && mode === 'cards'}
                  onClick={() => help(true)}
                >
                  {tr('Показать ответ')}
                </button>
                {quickStudent && format === 'write' && choices.length > 1 && (
                  <button
                    type="button"
                    aria-label={tr('Выбрать из вариантов')}
                    className="link"
                    onClick={() => setFormat('choice')}
                  >
                    {tr('Варианты')}
                  </button>
                )}
              </div>
            ))}
        </Form>
      )}
    </section>
  );
}
